// Package usecase implements the mixers module's flows
// (03-gameplay-backend §4.4): listing the four mixer slots, buying the next
// slot and upgrading an idle owned mixer. Economy values come exclusively from
// pkg/gameconfig and error names/messages from pkg/lang.
package usecase

import (
	"context"
	"fmt"
	"time"

	mixdomain "chem-factory/internal/modules/mixer/domain"
	"chem-factory/internal/modules/mixers/core/dto"
	"chem-factory/internal/modules/mixers/core/port"
	mixersdomain "chem-factory/internal/modules/mixers/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
)

const (
	statusMixing = "mixing"
	statusReady  = "ready"
)

type mixersUsecase struct {
	mixersRepo port.MixersRepository
	activeRepo port.ActiveMixReader
	userRepo   port.UserRepository
	transactor port.Transactor
}

func NewMixersUsecase(
	mixersRepo port.MixersRepository,
	activeRepo port.ActiveMixReader,
	userRepo port.UserRepository,
	transactor port.Transactor,
) *mixersUsecase {
	return &mixersUsecase{
		mixersRepo: mixersRepo,
		activeRepo: activeRepo,
		userRepo:   userRepo,
		transactor: transactor,
	}
}

// ownedMixerState builds the MixerState of an owned mixer at its current tier.
// active is the mix occupying the mixer, or nil when it is idle. A stored tier
// outside the gameconfig table is a data/programming error reported as
// Internal. At the maximum tier next_tier and upgrade_cost stay nil.
func ownedMixerState(mixer mixersdomain.Mixer, active *dto.ActiveMix) (dto.MixerState, error) {
	tier, ok := gameconfig.Tier(mixer.Tier)
	if !ok {
		return dto.MixerState{}, apperr.Internal(fmt.Errorf(
			"mixers: mixer %d has invalid tier %d", mixer.ID, mixer.Tier))
	}

	mixerID := mixer.ID
	tierIndex := mixer.Tier
	tierKey := tier.Key
	tierName := tier.Name
	speedFactor := float64(tier.SpeedNum) / float64(tier.SpeedDen)

	state := dto.MixerState{
		Slot:        mixer.SlotIndex,
		Owned:       true,
		MixerID:     &mixerID,
		Tier:        &tierIndex,
		TierKey:     &tierKey,
		TierName:    &tierName,
		SpeedFactor: &speedFactor,
		ActiveMix:   active,
	}

	if mixer.Tier < gameconfig.MixerMaxTier {
		next, ok := gameconfig.Tier(mixer.Tier + 1)
		if !ok {
			return dto.MixerState{}, apperr.Internal(fmt.Errorf(
				"mixers: mixer %d: next tier %d is missing from gameconfig", mixer.ID, mixer.Tier+1))
		}
		upgradeCost := tier.UpgradeCost
		state.NextTier = &dto.NextTier{Key: next.Key, Name: next.Name}
		state.UpgradeCost = &upgradeCost
	}

	return state, nil
}

// lockedMixerState builds the MixerState of a slot the user does not own.
// Slots 2..4 carry their price from MixerSlotCosts; slot 1 is free and never
// purchasable, so a (defensive) locked slot 1 keeps purchase_cost null.
func lockedMixerState(slot int) dto.MixerState {
	state := dto.MixerState{Slot: slot, Owned: false}
	if idx := slot - 2; idx >= 0 && idx < len(gameconfig.MixerSlotCosts) {
		cost := gameconfig.MixerSlotCosts[idx]
		state.PurchaseCost = &cost
	}
	return state
}

// activeMixState maps an active mix to its API view. Status and
// remaining_seconds derive from the effective duration (the stored
// DurationSeconds wins; EffectiveDuration/EffectiveRemainingSeconds with no
// material lookup), never from a per-material mix time.
func activeMixState(mix mixdomain.Mix) dto.ActiveMix {
	duration := mix.EffectiveDuration(0, false)
	remaining := mix.EffectiveRemainingSeconds(0, false)
	status := statusMixing
	if remaining <= 0 {
		remaining = 0
		status = statusReady
	}
	return dto.ActiveMix{
		MixID:            mix.ID,
		Status:           status,
		ReadyAt:          mix.DateTime.Add(time.Duration(duration) * time.Second).UTC(),
		RemainingSeconds: remaining,
	}
}

// List returns the caller's four mixer slots ordered 1..4 (§4.4). Owned slots
// carry tier details and their active mix (if any); missing slots are locked
// with their purchase price.
func (service *mixersUsecase) List(ctx context.Context, userID uint) (dto.MixersResponse, error) {
	owned, err := service.mixersRepo.ListByUser(ctx, userID)
	if err != nil {
		return dto.MixersResponse{}, apperr.From(err)
	}

	bySlot := make(map[int]mixersdomain.Mixer, len(owned))
	for _, mixer := range owned {
		if mixer.SlotIndex < 1 || mixer.SlotIndex > gameconfig.MixerMaxSlots {
			return dto.MixersResponse{}, apperr.Internal(fmt.Errorf(
				"mixers: mixer %d has slot index %d out of range [1,%d]", mixer.ID, mixer.SlotIndex, gameconfig.MixerMaxSlots))
		}
		if _, duplicate := bySlot[mixer.SlotIndex]; duplicate {
			return dto.MixersResponse{}, apperr.Internal(fmt.Errorf(
				"mixers: duplicate owned slot index %d", mixer.SlotIndex))
		}
		bySlot[mixer.SlotIndex] = mixer
	}

	states := make([]dto.MixerState, 0, gameconfig.MixerMaxSlots)
	for slot := 1; slot <= gameconfig.MixerMaxSlots; slot++ {
		mixer, ok := bySlot[slot]
		if !ok {
			states = append(states, lockedMixerState(slot))
			continue
		}

		var active *dto.ActiveMix
		mix, err := service.activeRepo.FindActiveByMixerID(ctx, mixer.ID)
		switch {
		case err == nil:
			state := activeMixState(mix)
			active = &state
		case apperr.Is(err, apperr.KindNotFound):
			// Idle mixer: no active mix.
		default:
			return dto.MixersResponse{}, apperr.From(err)
		}

		state, err := ownedMixerState(mixer, active)
		if err != nil {
			return dto.MixersResponse{}, err
		}
		states = append(states, state)
	}

	return dto.MixersResponse{Mixers: states}, nil
}

// BuySlot purchases the next mixer slot (slot 2/3/4 at 800/1600/3200) for the
// caller (§4.4). Inside one transaction: count owned mixers → price/limit
// check → debit → insert the slot with tier 0 → read balance. Any failure
// rolls the whole transaction back.
func (service *mixersUsecase) BuySlot(ctx context.Context, userID uint) (dto.BuyMixerResponse, error) {
	var response dto.BuyMixerResponse
	err := service.transactor.WithTx(ctx, func(txCtx context.Context) error {
		owned, err := service.mixersRepo.CountOwned(txCtx, userID)
		if err != nil {
			return err
		}
		cost, ok := gameconfig.MixerSlotCost(owned)
		if !ok {
			return apperr.Conflict(lang.ErrorMaxMixerSlots, lang.MessageMaxMixerSlots)
		}
		if err := service.userRepo.DebitBalance(txCtx, userID, cost); err != nil {
			return err
		}

		// InsertSlot maps a duplicate (user_id, slot_index) key to 409
		// max mixers reached; any other failure rolls the debit back.
		inserted, err := service.mixersRepo.InsertSlot(txCtx, userID, owned+1, 0, time.Now())
		if err != nil {
			return err
		}
		state, err := ownedMixerState(inserted, nil)
		if err != nil {
			return err
		}
		user, err := service.userRepo.FindByID(txCtx, userID)
		if err != nil {
			return err
		}

		response = dto.BuyMixerResponse{
			Message: lang.MessageMixerSlotPurchasedSuccessfully,
			Mixer:   state,
			Balance: user.Balance,
		}
		return nil
	})
	if err != nil {
		return dto.BuyMixerResponse{}, apperr.From(err)
	}
	return response, nil
}

// Upgrade raises an idle owned mixer by one tier for the cost of its current
// tier (§4.4). Inside one transaction the checks run in this order: ownership
// (404) → max tier (409) → active mix, mixing or ready (409) → debit (409
// insufficient balance) → conditional tier increment → read balance. Any
// failure rolls the debit and the upgrade back.
func (service *mixersUsecase) Upgrade(ctx context.Context, userID, mixerID uint) (dto.UpgradeMixerResponse, error) {
	var response dto.UpgradeMixerResponse
	err := service.transactor.WithTx(ctx, func(txCtx context.Context) error {
		mixer, err := service.mixersRepo.FindOwned(txCtx, mixerID, userID)
		if err != nil {
			return err
		}
		tier, ok := gameconfig.Tier(mixer.Tier)
		if !ok {
			return apperr.Internal(fmt.Errorf(
				"mixers: mixer %d has invalid tier %d", mixer.ID, mixer.Tier))
		}
		if mixer.Tier >= gameconfig.MixerMaxTier {
			return apperr.Conflict(lang.ErrorMixerAlreadyAtMaxTier, lang.MessageMixerAlreadyAtMaxTier)
		}
		busy, err := service.mixersRepo.HasActiveMix(txCtx, mixerID)
		if err != nil {
			return err
		}
		if busy {
			return apperr.Conflict(lang.ErrorMixerBusy, lang.MessageMixerBusy)
		}

		cost := tier.UpgradeCost
		if err := service.userRepo.DebitBalance(txCtx, userID, cost); err != nil {
			return err
		}
		// UpgradeTier touches 0 rows only on stale data and reports Internal;
		// the transaction rolls the debit back in that case.
		if err := service.mixersRepo.UpgradeTier(txCtx, mixerID, mixer.Tier, time.Now()); err != nil {
			return err
		}

		upgraded := mixer
		upgraded.Tier = mixer.Tier + 1
		state, err := ownedMixerState(upgraded, nil) // verified idle above
		if err != nil {
			return err
		}
		user, err := service.userRepo.FindByID(txCtx, userID)
		if err != nil {
			return err
		}

		response = dto.UpgradeMixerResponse{
			Message: lang.MessageMixerUpgradedSuccessfully,
			Mixer:   state,
			Cost:    cost,
			Balance: user.Balance,
		}
		return nil
	})
	if err != nil {
		return dto.UpgradeMixerResponse{}, apperr.From(err)
	}
	return response, nil
}
