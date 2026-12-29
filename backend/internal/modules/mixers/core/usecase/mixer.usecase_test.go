package usecase_test

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"testing"
	"time"

	mixdomain "chem-factory/internal/modules/mixer/domain"
	"chem-factory/internal/modules/mixers/core/dto"
	"chem-factory/internal/modules/mixers/core/port"
	"chem-factory/internal/modules/mixers/core/usecase"
	mixersdomain "chem-factory/internal/modules/mixers/domain"
	userdomain "chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

const testUserID uint = 7

func ptr[T any](v T) *T { return &v }

// state is the in-memory world shared by the fakes. fakeTransactor snapshots
// and restores it on error, so rollback assertions test real usecase outcomes.
type state struct {
	balance int
	mixers  []mixersdomain.Mixer
	active  map[uint]mixdomain.Mix
	nextID  uint
}

func (s *state) clone() state {
	c := state{balance: s.balance, nextID: s.nextID, active: make(map[uint]mixdomain.Mix, len(s.active))}
	c.mixers = append([]mixersdomain.Mixer(nil), s.mixers...)
	for id, mix := range s.active {
		c.active[id] = mix
	}
	return c
}

type callLog struct{ calls []string }

func (l *callLog) add(call string) { l.calls = append(l.calls, call) }

func (l *callLog) want(t *testing.T, want ...string) {
	t.Helper()
	if !reflect.DeepEqual(l.calls, want) {
		t.Fatalf("calls = %v, want %v", l.calls, want)
	}
}

type fakeMixersRepo struct {
	st                                                        *state
	log                                                       *callLog
	listErr, findErr, countErr, insertErr, upgradeErr, hasErr error
}

func (f *fakeMixersRepo) ListByUser(_ context.Context, userID uint) ([]mixersdomain.Mixer, error) {
	f.log.add("mixers.ListByUser")
	if f.listErr != nil {
		return nil, f.listErr
	}
	var out []mixersdomain.Mixer
	for _, m := range f.st.mixers {
		if m.UserID == userID {
			out = append(out, m)
		}
	}
	return out, nil
}

func (f *fakeMixersRepo) FindOwned(_ context.Context, mixerID, userID uint) (mixersdomain.Mixer, error) {
	f.log.add("mixers.FindOwned")
	if f.findErr != nil {
		return mixersdomain.Mixer{}, f.findErr
	}
	for _, m := range f.st.mixers {
		if m.ID == mixerID && m.UserID == userID {
			return m, nil
		}
	}
	return mixersdomain.Mixer{}, apperr.NotFound(lang.ErrorMixerNotFound, lang.MessageMixerNotFound)
}

func (f *fakeMixersRepo) CountOwned(_ context.Context, userID uint) (int, error) {
	f.log.add("mixers.CountOwned")
	if f.countErr != nil {
		return 0, f.countErr
	}
	count := 0
	for _, m := range f.st.mixers {
		if m.UserID == userID {
			count++
		}
	}
	return count, nil
}

func (f *fakeMixersRepo) InsertSlot(_ context.Context, userID uint, slotIndex, tier int, now time.Time) (mixersdomain.Mixer, error) {
	f.log.add("mixers.InsertSlot")
	if f.insertErr != nil {
		return mixersdomain.Mixer{}, f.insertErr
	}
	for _, m := range f.st.mixers {
		if m.UserID == userID && m.SlotIndex == slotIndex {
			return mixersdomain.Mixer{}, apperr.Conflict(lang.ErrorMaxMixerSlots, lang.MessageMaxMixerSlots)
		}
	}
	f.st.nextID++
	m := mixersdomain.Mixer{ID: f.st.nextID, UserID: userID, SlotIndex: slotIndex, Tier: tier, CreatedAt: now}
	f.st.mixers = append(f.st.mixers, m)
	return m, nil
}

func (f *fakeMixersRepo) UpgradeTier(_ context.Context, mixerID uint, fromTier int, now time.Time) error {
	f.log.add("mixers.UpgradeTier")
	if f.upgradeErr != nil {
		return f.upgradeErr
	}
	for i := range f.st.mixers {
		m := &f.st.mixers[i]
		if m.ID == mixerID && m.Tier == fromTier {
			m.Tier++
			stamp := now
			m.UpgradedAt = &stamp
			return nil
		}
	}
	return apperr.Internal(errors.New("stale tier"))
}

func (f *fakeMixersRepo) HasActiveMix(_ context.Context, mixerID uint) (bool, error) {
	f.log.add("mixers.HasActiveMix")
	if f.hasErr != nil {
		return false, f.hasErr
	}
	_, ok := f.st.active[mixerID]
	return ok, nil
}

type fakeActiveMixReader struct {
	st    *state
	log   *callLog
	err   error
	asked []uint
}

func (f *fakeActiveMixReader) FindActiveByMixerID(_ context.Context, mixerID uint) (mixdomain.Mix, error) {
	f.log.add("mixer.FindActiveByMixerID")
	f.asked = append(f.asked, mixerID)
	if f.err != nil {
		return mixdomain.Mix{}, f.err
	}
	mix, ok := f.st.active[mixerID]
	if !ok {
		return mixdomain.Mix{}, apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
	}
	return mix, nil
}

type fakeUserRepo struct {
	st                *state
	log               *callLog
	debitErr, findErr error
	debits            []int
}

func (f *fakeUserRepo) FindByID(_ context.Context, id uint) (userdomain.User, error) {
	f.log.add("user.FindByID")
	if f.findErr != nil {
		return userdomain.User{}, f.findErr
	}
	return userdomain.User{ID: id, Balance: f.st.balance}, nil
}

func (f *fakeUserRepo) DebitBalance(_ context.Context, _ uint, amount int) error {
	f.log.add("user.DebitBalance")
	f.debits = append(f.debits, amount)
	if f.debitErr != nil {
		return f.debitErr
	}
	if f.st.balance < amount {
		return apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
	}
	f.st.balance -= amount
	return nil
}

type fakeTransactor struct {
	st  *state
	log *callLog
}

func (f *fakeTransactor) WithTx(ctx context.Context, fn func(context.Context) error) error {
	f.log.add("tx.Begin")
	snapshot := f.st.clone()
	if err := fn(ctx); err != nil {
		*f.st = snapshot
		f.log.add("tx.Rollback")
		return err
	}
	f.log.add("tx.Commit")
	return nil
}

type fixture struct {
	st     *state
	log    *callLog
	repo   *fakeMixersRepo
	active *fakeActiveMixReader
	users  *fakeUserRepo
	svc    port.MixerService
}

func newFixture(st state) *fixture {
	if st.active == nil {
		st.active = map[uint]mixdomain.Mix{}
	}
	if st.nextID == 0 {
		st.nextID = 100
	}
	f := &fixture{st: &st, log: &callLog{}}
	f.repo = &fakeMixersRepo{st: f.st, log: f.log}
	f.active = &fakeActiveMixReader{st: f.st, log: f.log}
	f.users = &fakeUserRepo{st: f.st, log: f.log}
	f.svc = usecase.NewMixersUsecase(f.repo, f.active, f.users, &fakeTransactor{st: f.st, log: f.log})
	return f
}

func wantErr(t *testing.T, err error, kind apperr.Kind, name string) {
	t.Helper()
	if err == nil {
		t.Fatalf("err = nil, want kind %s name %q", kind, name)
	}
	ae := apperr.From(err)
	if ae.Kind != kind || ae.Name != name {
		t.Fatalf("err = kind %s name %q (%v), want kind %s name %q", ae.Kind, ae.Name, err, kind, name)
	}
}

func TestListReturnsFourSlotsWithLockedOwnedAndActiveStates(t *testing.T) {
	base := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	mixing := mixdomain.Mix{ID: 12, UserID: testUserID, MixerID: 11, DateTime: time.Now().Add(-2 * time.Second), DurationSeconds: 600}
	ready := mixdomain.Mix{ID: 13, UserID: testUserID, MixerID: 14, DateTime: base, DurationSeconds: 120}
	f := newFixture(state{
		mixers: []mixersdomain.Mixer{
			{ID: 11, UserID: testUserID, SlotIndex: 1, Tier: 1},
			{ID: 14, UserID: testUserID, SlotIndex: 3, Tier: 7},
			{ID: 15, UserID: testUserID, SlotIndex: 4, Tier: 0},
		},
		active: map[uint]mixdomain.Mix{11: mixing, 14: ready},
	})

	got, err := f.svc.List(context.Background(), testUserID)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	if len(got.Mixers) != 4 {
		t.Fatalf("len(mixers) = %d, want 4", len(got.Mixers))
	}

	// Slot 1 carries a mixing mix: remaining is derived from the stored 600 s
	// duration, so it lies in (0, 600].
	am := got.Mixers[0].ActiveMix
	if am == nil || am.RemainingSeconds <= 0 || am.RemainingSeconds > 600 {
		t.Fatalf("slot 1 active_mix = %+v, want mixing with remaining in (0,600]", am)
	}
	want := []dto.MixerState{
		{
			Slot: 1, Owned: true, MixerID: ptr(uint(11)), Tier: ptr(1), TierKey: ptr("rocky"), TierName: ptr("Rocky"),
			SpeedFactor: ptr(1.25), NextTier: &dto.NextTier{Key: "iron", Name: "Iron"}, UpgradeCost: ptr(400),
			ActiveMix: &dto.ActiveMix{
				MixID: 12, Status: "mixing",
				ReadyAt: mixing.DateTime.Add(600 * time.Second).UTC(), RemainingSeconds: am.RemainingSeconds,
			},
		},
		{Slot: 2, Owned: false, PurchaseCost: ptr(800)},
		{
			Slot: 3, Owned: true, MixerID: ptr(uint(14)), Tier: ptr(7), TierKey: ptr("rainbow_magician"), TierName: ptr("Rainbow Magician"),
			SpeedFactor: ptr(5.0),
			ActiveMix:   &dto.ActiveMix{MixID: 13, Status: "ready", ReadyAt: base.Add(120 * time.Second).UTC(), RemainingSeconds: 0},
		},
		{
			Slot: 4, Owned: true, MixerID: ptr(uint(15)), Tier: ptr(0), TierKey: ptr("woody"), TierName: ptr("Woody"),
			SpeedFactor: ptr(1.0), NextTier: &dto.NextTier{Key: "rocky", Name: "Rocky"}, UpgradeCost: ptr(200),
		},
	}
	if !reflect.DeepEqual(got.Mixers, want) {
		t.Fatalf("mixers =\n%+v\nwant\n%+v", got.Mixers, want)
	}
	if !reflect.DeepEqual(f.active.asked, []uint{11, 14, 15}) {
		t.Fatalf("active mix lookups = %v, want only owned mixers [11 14 15]", f.active.asked)
	}
}

func TestListMapsEveryTierFromGameconfig(t *testing.T) {
	keys := []string{"woody", "rocky", "iron", "bronze", "silver", "golden", "diamond", "rainbow_magician"}
	names := []string{"Woody", "Rocky", "Iron", "Bronze", "Silver", "Golden", "Diamond", "Rainbow Magician"}
	speeds := []float64{1, 1.25, 1.6, 2, 2.5, 3.2, 4, 5}
	costs := []int{200, 400, 800, 1500, 2500, 4000, 6000, 0}
	for tier := 0; tier <= 7; tier++ {
		f := newFixture(state{mixers: []mixersdomain.Mixer{{ID: 1, UserID: testUserID, SlotIndex: 1, Tier: tier}}})
		got, err := f.svc.List(context.Background(), testUserID)
		if err != nil {
			t.Fatalf("tier %d: List: %v", tier, err)
		}
		s := got.Mixers[0]
		if *s.Tier != tier || *s.TierKey != keys[tier] || *s.TierName != names[tier] || *s.SpeedFactor != speeds[tier] {
			t.Fatalf("tier %d: state = %+v", tier, s)
		}
		if tier == 7 {
			if s.NextTier != nil || s.UpgradeCost != nil {
				t.Fatalf("max tier: next_tier/upgrade_cost = %+v/%v, want nil/nil", s.NextTier, s.UpgradeCost)
			}
			continue
		}
		if s.NextTier == nil || *s.NextTier != (dto.NextTier{Key: keys[tier+1], Name: names[tier+1]}) {
			t.Fatalf("tier %d: next_tier = %+v, want %s", tier, s.NextTier, keys[tier+1])
		}
		if s.UpgradeCost == nil || *s.UpgradeCost != costs[tier] {
			t.Fatalf("tier %d: upgrade_cost = %v, want %d", tier, s.UpgradeCost, costs[tier])
		}
	}
}

func TestListErrors(t *testing.T) {
	owned := []mixersdomain.Mixer{{ID: 1, UserID: testUserID, SlotIndex: 1, Tier: 0}}
	cases := []struct {
		name     string
		mixers   []mixersdomain.Mixer
		setup    func(*fixture)
		wantKind apperr.Kind
		wantName string
	}{
		{"list repo error", nil, func(f *fixture) { f.repo.listErr = errors.New("db down") }, apperr.KindInternal, lang.ErrorUnexpected},
		{"invalid stored tier", []mixersdomain.Mixer{{ID: 1, UserID: testUserID, SlotIndex: 1, Tier: 8}}, nil, apperr.KindInternal, lang.ErrorUnexpected},
		{"slot index out of range", []mixersdomain.Mixer{{ID: 1, UserID: testUserID, SlotIndex: 5, Tier: 0}}, nil, apperr.KindInternal, lang.ErrorUnexpected},
		{"active mix lookup failure", owned, func(f *fixture) { f.active.err = errors.New("boom") }, apperr.KindInternal, lang.ErrorUnexpected},
		{"non-notfound active error propagates", owned, func(f *fixture) {
			f.active.err = apperr.Conflict("custom conflict", "conflict")
		}, apperr.KindConflict, "custom conflict"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(state{mixers: tc.mixers})
			if tc.setup != nil {
				tc.setup(f)
			}
			_, err := f.svc.List(context.Background(), testUserID)
			wantErr(t, err, tc.wantKind, tc.wantName)
		})
	}
}

func TestBuySlotSuccess(t *testing.T) {
	f := newFixture(state{balance: 1000, mixers: []mixersdomain.Mixer{{ID: 1, UserID: testUserID, SlotIndex: 1, Tier: 0}}})
	got, err := f.svc.BuySlot(context.Background(), testUserID)
	if err != nil {
		t.Fatalf("BuySlot: %v", err)
	}
	want := dto.BuyMixerResponse{
		Message: lang.MessageMixerSlotPurchasedSuccessfully,
		Mixer: dto.MixerState{
			Slot: 2, Owned: true, MixerID: ptr(uint(101)), Tier: ptr(0), TierKey: ptr("woody"), TierName: ptr("Woody"),
			SpeedFactor: ptr(1.0), NextTier: &dto.NextTier{Key: "rocky", Name: "Rocky"}, UpgradeCost: ptr(200),
		},
		Balance: 200,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("response = %+v, want %+v", got, want)
	}
	f.log.want(t, "tx.Begin", "mixers.CountOwned", "user.DebitBalance", "mixers.InsertSlot", "user.FindByID", "tx.Commit")
	if !reflect.DeepEqual(f.users.debits, []int{800}) || f.st.balance != 200 {
		t.Fatalf("debited = %v, balance = %d, want [800] and 200", f.users.debits, f.st.balance)
	}
	if len(f.st.mixers) != 2 {
		t.Fatalf("persisted mixers = %+v, want 2", f.st.mixers)
	}
	if m := f.st.mixers[1]; m.ID != 101 || m.UserID != testUserID || m.SlotIndex != 2 || m.Tier != 0 || m.CreatedAt.IsZero() {
		t.Fatalf("persisted mixer = %+v", m)
	}
}

func TestBuySlotPricesByOwnedCount(t *testing.T) {
	cases := []struct {
		owned, cost, wantSlot int
	}{
		{1, 800, 2},
		{2, 1600, 3},
		{3, 3200, 4},
	}
	for _, tc := range cases {
		t.Run(fmt.Sprintf("owned %d costs %d", tc.owned, tc.cost), func(t *testing.T) {
			st := state{balance: tc.cost + 55}
			for slot := 1; slot <= tc.owned; slot++ {
				st.mixers = append(st.mixers, mixersdomain.Mixer{ID: uint(slot), UserID: testUserID, SlotIndex: slot, Tier: 0})
			}
			f := newFixture(st)
			got, err := f.svc.BuySlot(context.Background(), testUserID)
			if err != nil {
				t.Fatalf("BuySlot: %v", err)
			}
			if got.Balance != 55 || got.Mixer.Slot != tc.wantSlot || !got.Mixer.Owned || got.Mixer.PurchaseCost != nil {
				t.Fatalf("response = %+v", got)
			}
			if got.Mixer.MixerID == nil || *got.Mixer.MixerID != 101 || *got.Mixer.Tier != 0 || *got.Mixer.TierKey != "woody" ||
				*got.Mixer.SpeedFactor != 1 || *got.Mixer.UpgradeCost != 200 || *got.Mixer.NextTier != (dto.NextTier{Key: "rocky", Name: "Rocky"}) {
				t.Fatalf("new mixer state = %+v", got.Mixer)
			}
			if !reflect.DeepEqual(f.users.debits, []int{tc.cost}) || f.st.balance != 55 || len(f.st.mixers) != tc.owned+1 {
				t.Fatalf("debited=%v balance=%d mixers=%d", f.users.debits, f.st.balance, len(f.st.mixers))
			}
		})
	}
}

func TestBuySlotErrorsRollBack(t *testing.T) {
	four := []mixersdomain.Mixer{
		{ID: 1, UserID: testUserID, SlotIndex: 1, Tier: 0},
		{ID: 2, UserID: testUserID, SlotIndex: 2, Tier: 0},
		{ID: 3, UserID: testUserID, SlotIndex: 3, Tier: 0},
		{ID: 4, UserID: testUserID, SlotIndex: 4, Tier: 0},
	}
	cases := []struct {
		name      string
		st        state
		setup     func(*fixture)
		wantKind  apperr.Kind
		wantName  string
		wantLog   []string
		wantDebit bool
	}{
		{
			name: "all four slots owned", st: state{balance: 5000, mixers: four},
			wantKind: apperr.KindConflict, wantName: lang.ErrorMaxMixerSlots,
			wantLog: []string{"tx.Begin", "mixers.CountOwned", "tx.Rollback"},
		},
		{
			name: "insufficient balance", st: state{balance: 799, mixers: four[:1]},
			wantKind: apperr.KindConflict, wantName: lang.ErrorInsufficientBalance,
			wantLog: []string{"tx.Begin", "mixers.CountOwned", "user.DebitBalance", "tx.Rollback"}, wantDebit: true,
		},
		{
			name: "duplicate slot insert rolls back debit",
			st: state{balance: 5000, mixers: []mixersdomain.Mixer{
				{ID: 1, UserID: testUserID, SlotIndex: 1, Tier: 0},
				{ID: 2, UserID: testUserID, SlotIndex: 2, Tier: 0},
				{ID: 4, UserID: testUserID, SlotIndex: 4, Tier: 0},
			}},
			wantKind: apperr.KindConflict, wantName: lang.ErrorMaxMixerSlots,
			wantLog: []string{"tx.Begin", "mixers.CountOwned", "user.DebitBalance", "mixers.InsertSlot", "tx.Rollback"}, wantDebit: true,
		},
		{
			name: "insert failure rolls back debit", st: state{balance: 1000, mixers: four[:1]},
			setup:    func(f *fixture) { f.repo.insertErr = errors.New("insert failed") },
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			wantLog: []string{"tx.Begin", "mixers.CountOwned", "user.DebitBalance", "mixers.InsertSlot", "tx.Rollback"}, wantDebit: true,
		},
		{
			name: "balance read failure rolls back debit and insert", st: state{balance: 1000, mixers: four[:1]},
			setup:    func(f *fixture) { f.users.findErr = errors.New("read failed") },
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			wantLog: []string{"tx.Begin", "mixers.CountOwned", "user.DebitBalance", "mixers.InsertSlot", "user.FindByID", "tx.Rollback"}, wantDebit: true,
		},
		{
			name: "count failure", st: state{balance: 1000, mixers: four[:1]},
			setup:    func(f *fixture) { f.repo.countErr = errors.New("count failed") },
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			wantLog: []string{"tx.Begin", "mixers.CountOwned", "tx.Rollback"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(tc.st)
			if tc.setup != nil {
				tc.setup(f)
			}
			before := f.st.clone()
			_, err := f.svc.BuySlot(context.Background(), testUserID)
			wantErr(t, err, tc.wantKind, tc.wantName)
			f.log.want(t, tc.wantLog...)
			if gotDebit := len(f.users.debits) > 0; gotDebit != tc.wantDebit {
				t.Fatalf("debit attempted = %v, want %v", gotDebit, tc.wantDebit)
			}
			if !reflect.DeepEqual(*f.st, before) {
				t.Fatalf("state changed on failed BuySlot: got %+v, want %+v", *f.st, before)
			}
		})
	}
}

func TestUpgradeSuccess(t *testing.T) {
	cases := []struct {
		name      string
		tier      int
		balance   int
		wantCost  int
		wantState dto.MixerState
	}{
		{
			name: "tier 0 to tier 1", tier: 0, balance: 1000, wantCost: 200,
			wantState: dto.MixerState{
				Slot: 1, Owned: true, MixerID: ptr(uint(5)), Tier: ptr(1), TierKey: ptr("rocky"), TierName: ptr("Rocky"),
				SpeedFactor: ptr(1.25), NextTier: &dto.NextTier{Key: "iron", Name: "Iron"}, UpgradeCost: ptr(400),
			},
		},
		{
			name: "tier 6 to max tier", tier: 6, balance: 7000, wantCost: 6000,
			wantState: dto.MixerState{
				Slot: 1, Owned: true, MixerID: ptr(uint(5)), Tier: ptr(7), TierKey: ptr("rainbow_magician"), TierName: ptr("Rainbow Magician"),
				SpeedFactor: ptr(5.0),
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(state{balance: tc.balance, mixers: []mixersdomain.Mixer{{ID: 5, UserID: testUserID, SlotIndex: 1, Tier: tc.tier}}})
			got, err := f.svc.Upgrade(context.Background(), testUserID, 5)
			if err != nil {
				t.Fatalf("Upgrade: %v", err)
			}
			want := dto.UpgradeMixerResponse{
				Message: lang.MessageMixerUpgradedSuccessfully,
				Mixer:   tc.wantState,
				Cost:    tc.wantCost,
				Balance: tc.balance - tc.wantCost,
			}
			if !reflect.DeepEqual(got, want) {
				t.Fatalf("response = %+v, want %+v", got, want)
			}
			f.log.want(t, "tx.Begin", "mixers.FindOwned", "mixers.HasActiveMix", "user.DebitBalance", "mixers.UpgradeTier", "user.FindByID", "tx.Commit")
			if !reflect.DeepEqual(f.users.debits, []int{tc.wantCost}) {
				t.Fatalf("debited = %v, want [%d]", f.users.debits, tc.wantCost)
			}
			if f.st.balance != tc.balance-tc.wantCost || f.st.mixers[0].Tier != tc.tier+1 || f.st.mixers[0].UpgradedAt == nil {
				t.Fatalf("persisted state = balance %d, mixer %+v", f.st.balance, f.st.mixers[0])
			}
		})
	}
}

func TestUpgradeErrorsAndOrder(t *testing.T) {
	mixer := func(tier int) []mixersdomain.Mixer {
		return []mixersdomain.Mixer{{ID: 5, UserID: testUserID, SlotIndex: 1, Tier: tier}}
	}
	readyActive := map[uint]mixdomain.Mix{5: {ID: 12, UserID: testUserID, MixerID: 5, DateTime: time.Now().Add(-time.Hour), DurationSeconds: 60}}
	cases := []struct {
		name     string
		st       state
		setup    func(*fixture)
		mixerID  uint
		wantKind apperr.Kind
		wantName string
		wantLog  []string
	}{
		{
			name: "max tier before busy before balance", st: state{balance: 0, mixers: mixer(7), active: readyActive},
			mixerID: 5, wantKind: apperr.KindConflict, wantName: lang.ErrorMixerAlreadyAtMaxTier,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "tx.Rollback"},
		},
		{
			name: "active mix before balance", st: state{balance: 0, mixers: mixer(2), active: readyActive},
			mixerID: 5, wantKind: apperr.KindConflict, wantName: lang.ErrorMixerBusy,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "mixers.HasActiveMix", "tx.Rollback"},
		},
		{
			name: "foreign mixer is not found", st: state{balance: 5000, mixers: []mixersdomain.Mixer{{ID: 5, UserID: testUserID + 1, SlotIndex: 1, Tier: 0}}},
			mixerID: 5, wantKind: apperr.KindNotFound, wantName: lang.ErrorMixerNotFound,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "tx.Rollback"},
		},
		{
			name: "missing mixer is not found", st: state{balance: 5000},
			mixerID: 99, wantKind: apperr.KindNotFound, wantName: lang.ErrorMixerNotFound,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "tx.Rollback"},
		},
		{
			name: "insufficient balance", st: state{balance: 399, mixers: mixer(1)},
			mixerID: 5, wantKind: apperr.KindConflict, wantName: lang.ErrorInsufficientBalance,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "mixers.HasActiveMix", "user.DebitBalance", "tx.Rollback"},
		},
		{
			name: "upgrade failure rolls back debit", st: state{balance: 1000, mixers: mixer(0)},
			setup:   func(f *fixture) { f.repo.upgradeErr = errors.New("stale tier") },
			mixerID: 5, wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "mixers.HasActiveMix", "user.DebitBalance", "mixers.UpgradeTier", "tx.Rollback"},
		},
		{
			name: "balance read failure rolls back debit and upgrade", st: state{balance: 1000, mixers: mixer(0)},
			setup:   func(f *fixture) { f.users.findErr = errors.New("read failed") },
			mixerID: 5, wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "mixers.HasActiveMix", "user.DebitBalance", "mixers.UpgradeTier", "user.FindByID", "tx.Rollback"},
		},
		{
			name: "busy check failure", st: state{balance: 1000, mixers: mixer(0)},
			setup:   func(f *fixture) { f.repo.hasErr = errors.New("busy check failed") },
			mixerID: 5, wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "mixers.HasActiveMix", "tx.Rollback"},
		},
		{
			name: "invalid stored tier", st: state{balance: 1000, mixers: mixer(8)},
			mixerID: 5, wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			wantLog: []string{"tx.Begin", "mixers.FindOwned", "tx.Rollback"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture(tc.st)
			if tc.setup != nil {
				tc.setup(f)
			}
			before := f.st.clone()
			_, err := f.svc.Upgrade(context.Background(), testUserID, tc.mixerID)
			wantErr(t, err, tc.wantKind, tc.wantName)
			f.log.want(t, tc.wantLog...)
			if !reflect.DeepEqual(*f.st, before) {
				t.Fatalf("state changed on failed Upgrade: got %+v, want %+v", *f.st, before)
			}
		})
	}
}
