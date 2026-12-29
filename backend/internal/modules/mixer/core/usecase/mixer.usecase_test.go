package usecase

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/internal/modules/mixer/core/dto"
	mixdomain "chem-factory/internal/modules/mixer/domain"
	mixersdomain "chem-factory/internal/modules/mixers/domain"
	userdomain "chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
)

type callLog struct{ calls []string }

func (l *callLog) add(call string) { l.calls = append(l.calls, call) }

type fakeMixerRepo struct {
	log                  *callLog
	findByIDFn           func(context.Context, uint) (mixdomain.Mix, error)
	addFn                func(context.Context, *mixdomain.Mix) error
	getByUserIDFn        func(context.Context, uint) ([]mixdomain.Mix, error)
	findByUserIDIngrIDFn func(context.Context, uint, uint, uint) (mixdomain.Mix, error)
	deleteByIDOwnedFn    func(context.Context, uint, uint) error
	added                []mixdomain.Mix
}

func (f *fakeMixerRepo) FindByID(ctx context.Context, id uint) (mixdomain.Mix, error) {
	f.log.add("mixer.FindByID")
	return f.findByIDFn(ctx, id)
}

func (f *fakeMixerRepo) Add(ctx context.Context, mix *mixdomain.Mix) error {
	f.log.add("mixer.Add")
	if err := f.addFn(ctx, mix); err != nil {
		return err
	}
	f.added = append(f.added, *mix)
	return nil
}

func (f *fakeMixerRepo) GetByUserID(ctx context.Context, userID uint) ([]mixdomain.Mix, error) {
	f.log.add("mixer.GetByUserID")
	return f.getByUserIDFn(ctx, userID)
}

func (f *fakeMixerRepo) FindByUserIDIngrID(ctx context.Context, userID, firstID, secID uint) (mixdomain.Mix, error) {
	f.log.add("mixer.FindByUserIDIngrID")
	return f.findByUserIDIngrIDFn(ctx, userID, firstID, secID)
}

func (f *fakeMixerRepo) DeleteByIDOwned(ctx context.Context, id, userID uint) error {
	f.log.add("mixer.DeleteByIDOwned")
	return f.deleteByIDOwnedFn(ctx, id, userID)
}

type fakeMixerSlotRepo struct {
	log               *callLog
	findOwnedFn       func(context.Context, uint, uint) (mixersdomain.Mixer, error)
	findIdleForUserFn func(context.Context, uint) (mixersdomain.Mixer, error)
	hasActiveMixFn    func(context.Context, uint) (bool, error)
}

func (f *fakeMixerSlotRepo) FindOwned(ctx context.Context, mixerID, userID uint) (mixersdomain.Mixer, error) {
	f.log.add("slots.FindOwned")
	return f.findOwnedFn(ctx, mixerID, userID)
}

func (f *fakeMixerSlotRepo) FindIdleForUser(ctx context.Context, userID uint) (mixersdomain.Mixer, error) {
	f.log.add("slots.FindIdleForUser")
	return f.findIdleForUserFn(ctx, userID)
}

func (f *fakeMixerSlotRepo) HasActiveMix(ctx context.Context, mixerID uint) (bool, error) {
	f.log.add("slots.HasActiveMix")
	return f.hasActiveMixFn(ctx, mixerID)
}

type fakeUserRepo struct {
	log                 *callLog
	findUsernameByIDFn  func(context.Context, uint) (string, error)
	findByIDFn          func(context.Context, uint) (userdomain.User, error)
	updateLevelXPByIDFn func(context.Context, userdomain.User) error
	updated             []userdomain.User
}

func (f *fakeUserRepo) FindUsernameByID(ctx context.Context, id uint) (string, error) {
	f.log.add("user.FindUsernameByID")
	return f.findUsernameByIDFn(ctx, id)
}

func (f *fakeUserRepo) FindByID(ctx context.Context, id uint) (userdomain.User, error) {
	f.log.add("user.FindByID")
	return f.findByIDFn(ctx, id)
}

func (f *fakeUserRepo) UpdateLevelXPByID(ctx context.Context, user userdomain.User) error {
	f.log.add("user.UpdateLevelXPByID")
	f.updated = append(f.updated, user)
	return f.updateLevelXPByIDFn(ctx, user)
}

type fakeMaterialRepo struct {
	log            *callLog
	findNameByIDFn func(context.Context, uint) (string, error)
	findByIngrIDFn func(context.Context, uint, uint) (materialdomain.Material, error)
	findByIDFn     func(context.Context, uint) (materialdomain.Material, error)
	addFn          func(context.Context, *materialdomain.Material) error
	added          []materialdomain.Material
}

func (f *fakeMaterialRepo) FindNameByID(ctx context.Context, id uint) (string, error) {
	f.log.add("material.FindNameByID")
	return f.findNameByIDFn(ctx, id)
}

func (f *fakeMaterialRepo) FindByIngrID(ctx context.Context, firstID, secondID uint) (materialdomain.Material, error) {
	f.log.add("material.FindByIngrID")
	return f.findByIngrIDFn(ctx, firstID, secondID)
}

func (f *fakeMaterialRepo) FindByID(ctx context.Context, id uint) (materialdomain.Material, error) {
	f.log.add("material.FindByID")
	return f.findByIDFn(ctx, id)
}

func (f *fakeMaterialRepo) Add(ctx context.Context, material *materialdomain.Material) error {
	f.log.add("material.Add")
	if err := f.addFn(ctx, material); err != nil {
		return err
	}
	f.added = append(f.added, *material)
	return nil
}

type favoriteAddCall struct {
	userID, materialID uint
	now                time.Time
}

type fakeFavoriteRepo struct {
	log               *callLog
	addFn             func(context.Context, uint, uint, time.Time) error
	findFavoriteIDsFn func(context.Context, uint) (map[uint]bool, error)
	added             []favoriteAddCall
}

func (f *fakeFavoriteRepo) Add(ctx context.Context, userID, materialID uint, now time.Time) error {
	f.log.add("favorite.Add")
	if err := f.addFn(ctx, userID, materialID, now); err != nil {
		return err
	}
	f.added = append(f.added, favoriteAddCall{userID, materialID, now})
	return nil
}

func (f *fakeFavoriteRepo) FindFavoriteIDs(ctx context.Context, userID uint) (map[uint]bool, error) {
	f.log.add("favorite.FindFavoriteIDs")
	return f.findFavoriteIDsFn(ctx, userID)
}

type consumeCall struct {
	userID, materialID uint
	amount             int
}

type addToSlotsCall struct {
	userID, materialID uint
	amount             int
	now                time.Time
}

type fakeInventoryRepo struct {
	log                *callLog
	consumeFromSlotsFn func(context.Context, uint, uint, int) error
	addToSlotsFn       func(context.Context, uint, uint, int, time.Time) error
	consumes           []consumeCall
	added              []addToSlotsCall
}

func (f *fakeInventoryRepo) ConsumeFromSlots(ctx context.Context, userID, materialID uint, amount int) error {
	f.log.add("inventory.ConsumeFromSlots")
	f.consumes = append(f.consumes, consumeCall{userID, materialID, amount})
	return f.consumeFromSlotsFn(ctx, userID, materialID, amount)
}

func (f *fakeInventoryRepo) AddToSlots(ctx context.Context, userID, materialID uint, amount int, now time.Time) error {
	f.log.add("inventory.AddToSlots")
	f.added = append(f.added, addToSlotsCall{userID, materialID, amount, now})
	return f.addToSlotsFn(ctx, userID, materialID, amount, now)
}

type fakeTransactor struct {
	log   *callLog
	calls int
}

func (t *fakeTransactor) WithTx(ctx context.Context, fn func(context.Context) error) error {
	t.calls++
	t.log.add("tx.begin")
	err := fn(ctx)
	t.log.add("tx.end")
	return err
}

type testDeps struct {
	svc       *mixerUsecase
	log       *callLog
	mixer     *fakeMixerRepo
	slots     *fakeMixerSlotRepo
	user      *fakeUserRepo
	material  *fakeMaterialRepo
	favorite  *fakeFavoriteRepo
	inventory *fakeInventoryRepo
	tx        *fakeTransactor
}

func newTestDeps() *testDeps {
	l := &callLog{}
	d := &testDeps{
		log:       l,
		mixer:     &fakeMixerRepo{log: l},
		slots:     &fakeMixerSlotRepo{log: l},
		user:      &fakeUserRepo{log: l},
		material:  &fakeMaterialRepo{log: l},
		favorite:  &fakeFavoriteRepo{log: l},
		inventory: &fakeInventoryRepo{log: l},
		tx:        &fakeTransactor{log: l},
	}
	d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mixdomain.Mix{}, nil }
	d.mixer.addFn = func(_ context.Context, mix *mixdomain.Mix) error { mix.ID = 100; return nil }
	d.mixer.getByUserIDFn = func(context.Context, uint) ([]mixdomain.Mix, error) { return nil, nil }
	d.mixer.findByUserIDIngrIDFn = func(context.Context, uint, uint, uint) (mixdomain.Mix, error) {
		return mixdomain.Mix{}, nil
	}
	d.mixer.deleteByIDOwnedFn = func(context.Context, uint, uint) error { return nil }
	d.slots.findOwnedFn = func(_ context.Context, mixerID, userID uint) (mixersdomain.Mixer, error) {
		return mixersdomain.Mixer{ID: mixerID, UserID: userID, Tier: 0}, nil
	}
	d.slots.findIdleForUserFn = func(_ context.Context, userID uint) (mixersdomain.Mixer, error) {
		return mixersdomain.Mixer{ID: 1, UserID: userID, Tier: 0}, nil
	}
	d.slots.hasActiveMixFn = func(context.Context, uint) (bool, error) { return false, nil }
	d.user.findUsernameByIDFn = func(context.Context, uint) (string, error) { return "alice", nil }
	d.user.findByIDFn = func(_ context.Context, id uint) (userdomain.User, error) {
		return userdomain.User{ID: id, Username: "alice", Level: 1}, nil
	}
	d.user.updateLevelXPByIDFn = func(context.Context, userdomain.User) error { return nil }
	d.material.findNameByIDFn = func(context.Context, uint) (string, error) { return "ingredient", nil }
	d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
		return materialdomain.Material{}, notFoundMaterial()
	}
	// Ingredient price lookup defaults: water (id 1) = 5, dirt (id 2) = 15,
	// any other raw ingredient = 10.
	d.material.findByIDFn = func(_ context.Context, id uint) (materialdomain.Material, error) {
		switch id {
		case 1:
			return materialdomain.Material{ID: 1, Name: "water", Price: 5, MixTime: 30, Type: "liquid"}, nil
		case 2:
			return materialdomain.Material{ID: 2, Name: "dirt", Price: 15, MixTime: 30, Type: "solid"}, nil
		default:
			return materialdomain.Material{ID: id, Name: "ingredient", Price: 10, MixTime: 30, Type: "solid"}, nil
		}
	}
	d.material.addFn = func(_ context.Context, m *materialdomain.Material) error { m.ID = 20; return nil }
	d.favorite.addFn = func(context.Context, uint, uint, time.Time) error { return nil }
	d.favorite.findFavoriteIDsFn = func(context.Context, uint) (map[uint]bool, error) { return map[uint]bool{}, nil }
	d.inventory.consumeFromSlotsFn = func(context.Context, uint, uint, int) error { return nil }
	d.inventory.addToSlotsFn = func(context.Context, uint, uint, int, time.Time) error { return nil }
	d.svc = NewMixerUsecase(d.mixer, d.slots, d.user, d.material, d.favorite, d.inventory, d.tx)
	return d
}

func requireNoCalls(t *testing.T, d *testDeps) {
	t.Helper()
	if len(d.log.calls) != 0 {
		t.Fatalf("expected no repo/tx calls, got %v", d.log.calls)
	}
}

func requireCalls(t *testing.T, d *testDeps, want ...string) {
	t.Helper()
	if fmt.Sprint(d.log.calls) != fmt.Sprint(want) {
		t.Fatalf("call order = %v, want %v", d.log.calls, want)
	}
}

func requireErr(t *testing.T, err error, kind apperr.Kind, name, message string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error kind=%s name=%q, got nil", kind, name)
	}
	ae := apperr.From(err)
	if ae.Kind != kind || (name != "" && ae.Name != name) || (message != "" && ae.Message != message) {
		t.Fatalf("error = kind %s name %q message %q, want kind %s name %q message %q", ae.Kind, ae.Name, ae.Message, kind, name, message)
	}
}

func notFoundMix() error {
	return apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
}

func notFoundMaterial() error {
	return apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
}

func notFoundMixer() error {
	return apperr.NotFound(lang.ErrorMixerNotFound, lang.MessageMixerNotFound)
}

func TestMixValidationPrecedence(t *testing.T) {
	maxUint := ^uint(0)
	maxInt64 := maxUint >> 1      // math.MaxInt64 on 64-bit platforms
	aboveMaxInt64 := maxInt64 + 1 // 2^63 on 64-bit platforms

	cases := []struct {
		name    string
		request dto.MixRequest
		want    string
	}{
		{"first zero beats second zero and amount", dto.MixRequest{FirstIngredientID: 0, SecondIngredientID: 0, Amount: 0}, lang.ErrorInvalidIngredientID},
		{"second zero beats amount", dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 0, Amount: 0}, lang.ErrorInvalidIngredientID},
		{"first above max int64 beats second and amount", dto.MixRequest{FirstIngredientID: aboveMaxInt64, SecondIngredientID: 0, Amount: 0}, lang.ErrorInvalidIngredientID},
		{"first above max int64 beats valid second and amount", dto.MixRequest{FirstIngredientID: aboveMaxInt64, SecondIngredientID: 2, Amount: 1}, lang.ErrorInvalidIngredientID},
		{"second above max int64 beats amount", dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: aboveMaxInt64, Amount: 0}, lang.ErrorInvalidIngredientID},
		{"first max uint", dto.MixRequest{FirstIngredientID: maxUint, SecondIngredientID: 1, Amount: 1}, lang.ErrorInvalidIngredientID},
		{"second max uint", dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: maxUint, Amount: 1}, lang.ErrorInvalidIngredientID},
		{"both max uint", dto.MixRequest{FirstIngredientID: maxUint, SecondIngredientID: maxUint, Amount: 1}, lang.ErrorInvalidIngredientID},
		{"amount zero", dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: 0}, lang.ErrorInvalidMixAmount},
		{"amount above ten", dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: 11, MixerID: 1}, lang.ErrorInvalidMixAmount},
		{"amount negative", dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: -1}, lang.ErrorInvalidMixAmount},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d := newTestDeps()
			_, err := d.svc.Mix(context.Background(), tc.request, 1)
			requireErr(t, err, apperr.KindBadRequest, tc.want, "")
			requireNoCalls(t, d)
		})
	}
}

// TestMixIngredientIDMaxInt64PassesValidation pins the upper boundary of
// F-GP-01: math.MaxInt64 is a valid SQLite signed 64-bit id and must pass
// usecase validation (while MaxInt64+1/MaxUint are rejected above).
func TestMixIngredientIDMaxInt64PassesValidation(t *testing.T) {
	maxInt64 := ^uint(0) >> 1
	requests := []dto.MixRequest{
		{FirstIngredientID: 1, SecondIngredientID: maxInt64, Amount: 1},
		{FirstIngredientID: maxInt64, SecondIngredientID: 1, Amount: 1},
	}
	for _, req := range requests {
		t.Run(fmt.Sprintf("first=%d second=%d", req.FirstIngredientID, req.SecondIngredientID), func(t *testing.T) {
			d := newTestDeps()
			resp, err := d.svc.Mix(context.Background(), req, 1)
			if err != nil {
				t.Fatalf("Mix() validation rejected max int64 ingredient id: %v", err)
			}
			if d.tx.calls != 1 || len(d.mixer.added) != 1 {
				t.Fatalf("Mix() did not run transaction/insert for max int64 id: tx=%d added=%d", d.tx.calls, len(d.mixer.added))
			}
			stored := d.mixer.added[0]
			if stored.FirstIngredientID != 1 || stored.SecondIngredientID != maxInt64 {
				t.Fatalf("stored mix ingredients = (%d, %d), want normalized (1, %d)", stored.FirstIngredientID, stored.SecondIngredientID, maxInt64)
			}
			if resp.FirstIngredientID != 1 || resp.SecondIngredientID != maxInt64 {
				t.Fatalf("response ingredients = (%d, %d), want (1, %d)", resp.FirstIngredientID, resp.SecondIngredientID, maxInt64)
			}
		})
	}
}

func TestMixExplicitMixerErrors(t *testing.T) {
	const userID uint = 7
	req := dto.MixRequest{FirstIngredientID: 2, SecondIngredientID: 1, Amount: 1, MixerID: 9}

	t.Run("mixer not found or not owned propagates 404", func(t *testing.T) {
		d := newTestDeps()
		d.slots.findOwnedFn = func(context.Context, uint, uint) (mixersdomain.Mixer, error) {
			return mixersdomain.Mixer{}, notFoundMixer()
		}
		_, err := d.svc.Mix(context.Background(), req, userID)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMixerNotFound, lang.MessageMixerNotFound)
		requireCalls(t, d, "tx.begin", "slots.FindOwned", "tx.end")
	})

	t.Run("busy mixer is rejected before any insert or consume", func(t *testing.T) {
		d := newTestDeps()
		d.slots.findOwnedFn = func(_ context.Context, mixerID, uid uint) (mixersdomain.Mixer, error) {
			if mixerID != 9 || uid != userID {
				t.Fatalf("FindOwned(%d,%d), want (%d,%d)", mixerID, uid, 9, userID)
			}
			return mixersdomain.Mixer{ID: 9, UserID: uid, Tier: 2}, nil
		}
		d.slots.hasActiveMixFn = func(_ context.Context, mixerID uint) (bool, error) {
			if mixerID != 9 {
				t.Fatalf("HasActiveMix(%d), want 9", mixerID)
			}
			return true, nil
		}
		_, err := d.svc.Mix(context.Background(), req, userID)
		requireErr(t, err, apperr.KindConflict, lang.ErrorMixerBusy, lang.MessageMixerBusy)
		requireCalls(t, d, "tx.begin", "slots.FindOwned", "slots.HasActiveMix", "tx.end")
		if len(d.mixer.added) != 0 || len(d.inventory.consumes) != 0 {
			t.Fatalf("no insert/consume allowed on busy mixer: added=%v consumes=%v", d.mixer.added, d.inventory.consumes)
		}
	})

	t.Run("HasActiveMix error propagates unchanged", func(t *testing.T) {
		d := newTestDeps()
		boom := apperr.Conflict("probe conflict", "probe message")
		d.slots.hasActiveMixFn = func(context.Context, uint) (bool, error) { return false, boom }
		_, err := d.svc.Mix(context.Background(), req, userID)
		requireErr(t, err, apperr.KindConflict, "probe conflict", "probe message")
		requireCalls(t, d, "tx.begin", "slots.FindOwned", "slots.HasActiveMix", "tx.end")
	})
}

func TestMixAutoMixer(t *testing.T) {
	const userID uint = 7
	req := dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: 1}

	t.Run("no idle mixer maps NotFound to 409 no idle mixer", func(t *testing.T) {
		d := newTestDeps()
		d.slots.findIdleForUserFn = func(_ context.Context, uid uint) (mixersdomain.Mixer, error) {
			if uid != userID {
				t.Fatalf("FindIdleForUser(%d), want %d", uid, userID)
			}
			return mixersdomain.Mixer{}, notFoundMixer()
		}
		_, err := d.svc.Mix(context.Background(), req, userID)
		requireErr(t, err, apperr.KindConflict, lang.ErrorNoIdleMixer, lang.MessageNoIdleMixer)
		requireCalls(t, d, "tx.begin", "slots.FindIdleForUser", "tx.end")
	})

	t.Run("other idle lookup errors are not rewritten", func(t *testing.T) {
		d := newTestDeps()
		d.slots.findIdleForUserFn = func(context.Context, uint) (mixersdomain.Mixer, error) {
			return mixersdomain.Mixer{}, apperr.Internal(errors.New("db down"))
		}
		_, err := d.svc.Mix(context.Background(), req, userID)
		requireErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
		requireCalls(t, d, "tx.begin", "slots.FindIdleForUser", "tx.end")
	})
}

func TestMixStartOrderAndDuration(t *testing.T) {
	const userID uint = 7
	cases := []struct {
		name         string
		mixerID      uint
		tier         int
		first        uint
		second       uint
		txMaterial   *materialdomain.Material
		txErr        error
		wantBase     int
		wantDuration int
	}{
		{"explicit rocky tier shortens named recipe 30 to 24", 3, 1, 5, 2, &materialdomain.Material{ID: 8, Name: "mud", MixTime: 30}, nil, 30, 24},
		{"auto woody tier unnamed uses discovery 30", 0, 0, 1, 2, nil, notFoundMaterial(), 30, 30},
		{"named recipe with zero mix_time uses discovery 30", 0, 0, 1, 2, &materialdomain.Material{ID: 8, Name: "zero", MixTime: 0}, nil, 30, 30},
		{"explicit iron tier rounds up 10 to 7", 4, 2, 1, 2, &materialdomain.Material{ID: 8, Name: "fast", MixTime: 10}, nil, 10, 7},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d := newTestDeps()
			d.slots.findOwnedFn = func(_ context.Context, mixerID, uid uint) (mixersdomain.Mixer, error) {
				return mixersdomain.Mixer{ID: mixerID, UserID: uid, Tier: tc.tier}, nil
			}
			d.slots.findIdleForUserFn = func(_ context.Context, uid uint) (mixersdomain.Mixer, error) {
				return mixersdomain.Mixer{ID: 1, UserID: uid, Tier: tc.tier}, nil
			}
			wantFirst, wantSecond := tc.first, tc.second
			if wantFirst > wantSecond {
				wantFirst, wantSecond = wantSecond, wantFirst
			}
			lookups := 0
			d.material.findByIngrIDFn = func(_ context.Context, first, second uint) (materialdomain.Material, error) {
				lookups++
				if first != wantFirst || second != wantSecond {
					t.Fatalf("FindByIngrID(%d,%d), want normalized (%d,%d)", first, second, wantFirst, wantSecond)
				}
				if lookups == 1 {
					if tc.txErr != nil {
						return materialdomain.Material{}, tc.txErr
					}
					return *tc.txMaterial, nil
				}
				if tc.txErr != nil {
					return materialdomain.Material{}, tc.txErr
				}
				return materialdomain.Material{ID: 8, Name: "mud", Price: 120, MixTime: tc.wantBase, Type: "solid", SoldCount: 3}, nil
			}
			d.mixer.addFn = func(_ context.Context, mix *mixdomain.Mix) error { mix.ID = 41; return nil }
			d.favorite.findFavoriteIDsFn = func(context.Context, uint) (map[uint]bool, error) {
				return map[uint]bool{8: true}, nil
			}

			before := time.Now()
			resp, err := d.svc.Mix(context.Background(), dto.MixRequest{
				FirstIngredientID: tc.first, SecondIngredientID: tc.second, Amount: 2, MixerID: tc.mixerID,
			}, userID)
			after := time.Now()
			if err != nil {
				t.Fatalf("Mix: %v", err)
			}

			if got := gameconfig.MixDuration(tc.wantBase, tc.tier); got != tc.wantDuration {
				t.Fatalf("test expectation drift: MixDuration(%d,%d)=%d want %d", tc.wantBase, tc.tier, got, tc.wantDuration)
			}
			if len(d.mixer.added) != 1 {
				t.Fatalf("inserted mixes = %d, want 1", len(d.mixer.added))
			}
			added := d.mixer.added[0]
			wantMixerID := uint(1)
			if tc.mixerID > 0 {
				wantMixerID = tc.mixerID
			}
			if added.ID != 41 || added.UserID != userID || added.FirstIngredientID != wantFirst || added.SecondIngredientID != wantSecond ||
				added.Amount != 2 || added.MixerID != wantMixerID || added.DurationSeconds != tc.wantDuration {
				t.Fatalf("inserted mix = %+v, want id 41 user %d (1,2) amount 2 mixer %d duration %d", added, userID, wantMixerID, tc.wantDuration)
			}
			if added.DateTime.Before(before) || added.DateTime.After(after) {
				t.Fatalf("inserted DateTime = %v, want within [%v,%v]", added.DateTime, before, after)
			}
			if len(d.inventory.consumes) != 2 || d.inventory.consumes[0].materialID != wantFirst || d.inventory.consumes[1].materialID != wantSecond {
				t.Fatalf("consumes = %+v, want material %d then %d", d.inventory.consumes, wantFirst, wantSecond)
			}

			wantReadyAt := added.DateTime.Add(time.Duration(tc.wantDuration) * time.Second).UTC()
			if resp.ID != 41 || resp.Message != lang.MessageMixSuccessfully || resp.Username != "alice" ||
				resp.MixerID == nil || *resp.MixerID != wantMixerID || resp.DurationSeconds != tc.wantDuration ||
				!resp.ReadyAt.Equal(wantReadyAt) || resp.DateTime != added.DateTime {
				t.Fatalf("response = %+v, want id 41 mixer %d duration %d ready_at %v", resp, wantMixerID, tc.wantDuration, wantReadyAt)
			}
			if tc.txErr != nil {
				if !resp.IsNew || resp.MaterialName != "" || resp.MaterialID != 0 || resp.MaterialLogo != nil ||
					resp.MaterialType != "" || resp.Favorite || resp.SoldCount != 0 || resp.MaterialPrice != 0 {
					t.Fatalf("unnamed response meta must be zero: %+v", resp)
				}
				// Unnamed responses carry the discovery-time price bounds for
				// the ingredients water (5) and dirt (15): 100 suggested / 120 max.
				if resp.SuggestedPrice != 100 || resp.MaxPrice != 120 {
					t.Fatalf("unnamed response price bounds = (%d, %d), want (100, 120)", resp.SuggestedPrice, resp.MaxPrice)
				}
				if resp.RemainingSeconds > tc.wantDuration {
					t.Fatalf("remaining = %d, want <= %d", resp.RemainingSeconds, tc.wantDuration)
				}
			} else if resp.IsNew || resp.MaterialName != "mud" || resp.MaterialID != 8 || !resp.Favorite || resp.SoldCount != 3 ||
				resp.MaterialLogo == nil || resp.MaterialType != "solid" || resp.MaterialPrice != 120 ||
				resp.SuggestedPrice != 0 || resp.MaxPrice != 0 {
				t.Fatalf("named response meta = %+v, want mud id 8 favorite sold 3 price 120 and no price bounds", resp)
			}

			prefix := []string{"tx.begin", "slots.FindOwned", "slots.HasActiveMix"}
			if tc.mixerID == 0 {
				prefix = []string{"tx.begin", "slots.FindIdleForUser"}
			}
			want := append(prefix, "material.FindByIngrID", "mixer.Add",
				"inventory.ConsumeFromSlots", "inventory.ConsumeFromSlots", "tx.end",
				"user.FindUsernameByID", "material.FindNameByID", "material.FindNameByID", "material.FindByIngrID")
			if tc.txErr == nil {
				want = append(want, "favorite.FindFavoriteIDs")
			} else {
				want = append(want, "material.FindByID", "material.FindByID")
			}
			requireCalls(t, d, want...)
		})
	}
}

func TestMixInsertFirstBeforeConsume(t *testing.T) {
	const userID uint = 7

	t.Run("same ingredient consumes twice after insert", func(t *testing.T) {
		d := newTestDeps()
		resp, err := d.svc.Mix(context.Background(), dto.MixRequest{FirstIngredientID: 3, SecondIngredientID: 3, Amount: 2}, userID)
		if err != nil {
			t.Fatalf("Mix: %v", err)
		}
		if len(d.mixer.added) != 1 || d.mixer.added[0].FirstIngredientID != 3 || d.mixer.added[0].SecondIngredientID != 3 {
			t.Fatalf("inserted mix = %+v, want (3,3)", d.mixer.added)
		}
		if len(d.inventory.consumes) != 2 || d.inventory.consumes[0].materialID != 3 || d.inventory.consumes[1].materialID != 3 {
			t.Fatalf("consumes = %+v, want 3 twice", d.inventory.consumes)
		}
		for _, c := range d.inventory.consumes {
			if c.userID != userID || c.amount != 2 {
				t.Fatalf("consume = %+v, want user %d amount 2", c, userID)
			}
		}
		if d.tx.calls != 1 || resp.ID != 100 {
			t.Fatalf("tx calls=%d resp.ID=%d, want 1 and 100", d.tx.calls, resp.ID)
		}
		// Same ingredient id fetches its price once; price 10 → 100/120 bounds.
		if resp.SuggestedPrice != 100 || resp.MaxPrice != 120 {
			t.Fatalf("same-ingredient price bounds = (%d, %d), want (100, 120)", resp.SuggestedPrice, resp.MaxPrice)
		}
		requireCalls(t, d,
			"tx.begin", "slots.FindIdleForUser", "material.FindByIngrID", "mixer.Add",
			"inventory.ConsumeFromSlots", "inventory.ConsumeFromSlots", "tx.end",
			"user.FindUsernameByID", "material.FindNameByID", "material.FindNameByID", "material.FindByIngrID",
			"material.FindByID")
	})

	t.Run("second consume failure propagates after insert", func(t *testing.T) {
		d := newTestDeps()
		calls := 0
		d.inventory.consumeFromSlotsFn = func(context.Context, uint, uint, int) error {
			calls++
			if calls == 2 {
				return apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
			}
			return nil
		}
		_, err := d.svc.Mix(context.Background(), dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: 1}, userID)
		requireErr(t, err, apperr.KindConflict, lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
		requireCalls(t, d, "tx.begin", "slots.FindIdleForUser", "material.FindByIngrID", "mixer.Add",
			"inventory.ConsumeFromSlots", "inventory.ConsumeFromSlots", "tx.end")
		if d.tx.calls != 1 {
			t.Fatalf("tx calls = %d, want 1 (error must roll back)", d.tx.calls)
		}
	})

	t.Run("insert duplicate conflict propagates before consume", func(t *testing.T) {
		d := newTestDeps()
		d.slots.hasActiveMixFn = func(context.Context, uint) (bool, error) { return false, nil }
		d.mixer.addFn = func(context.Context, *mixdomain.Mix) error {
			return apperr.Conflict(lang.ErrorMixerBusy, lang.MessageMixerBusy)
		}
		_, err := d.svc.Mix(context.Background(), dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: 1, MixerID: 5}, userID)
		requireErr(t, err, apperr.KindConflict, lang.ErrorMixerBusy, lang.MessageMixerBusy)
		requireCalls(t, d, "tx.begin", "slots.FindOwned", "slots.HasActiveMix", "material.FindByIngrID", "mixer.Add", "tx.end")
		if len(d.inventory.consumes) != 0 {
			t.Fatalf("consumes = %+v, want none", d.inventory.consumes)
		}
	})

	t.Run("response failure after commit is not swallowed", func(t *testing.T) {
		d := newTestDeps()
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{ID: 8, Name: "mud", MixTime: 30}, nil
		}
		d.favorite.findFavoriteIDsFn = func(context.Context, uint) (map[uint]bool, error) {
			return nil, errors.New("favorites down")
		}
		_, err := d.svc.Mix(context.Background(), dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: 1}, userID)
		requireErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
		if d.tx.calls != 1 {
			t.Fatalf("tx calls = %d, want 1", d.tx.calls)
		}
	})

	t.Run("missing username propagates", func(t *testing.T) {
		d := newTestDeps()
		d.user.findUsernameByIDFn = func(context.Context, uint) (string, error) { return "", notFoundMixer() }
		_, err := d.svc.Mix(context.Background(), dto.MixRequest{FirstIngredientID: 1, SecondIngredientID: 2, Amount: 1}, userID)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMixerNotFound, lang.MessageMixerNotFound)
	})
}

func TestMixes(t *testing.T) {
	const userID uint = 2
	logo := materialdomain.DefaultLogo("mud")

	t.Run("nil slice when none without favorites lookup", func(t *testing.T) {
		d := newTestDeps()
		resp, err := d.svc.Mixes(context.Background(), userID)
		if err != nil || resp.Mixes != nil {
			t.Fatalf("Mixes = %+v, %v; want nil slice", resp.Mixes, err)
		}
		requireCalls(t, d, "mixer.GetByUserID")
	})

	t.Run("legacy and new mixes with meta and timers", func(t *testing.T) {
		d := newTestDeps()
		now := time.Now()
		legacyUnnamed := mixdomain.Mix{ID: 1, UserID: userID, FirstIngredientID: 1, SecondIngredientID: 2, Amount: 1, DateTime: now.Add(-5 * time.Second)}
		newNamed := mixdomain.Mix{ID: 2, UserID: userID, FirstIngredientID: 3, SecondIngredientID: 4, Amount: 2, DateTime: now, MixerID: 7, DurationSeconds: 24}
		legacyZero := mixdomain.Mix{ID: 3, UserID: userID, FirstIngredientID: 5, SecondIngredientID: 6, Amount: 1, DateTime: now}
		d.mixer.getByUserIDFn = func(_ context.Context, uid uint) ([]mixdomain.Mix, error) {
			if uid != userID {
				t.Fatalf("GetByUserID(%d), want %d", uid, userID)
			}
			return []mixdomain.Mix{legacyUnnamed, newNamed, legacyZero}, nil
		}
		d.material.findByIngrIDFn = func(_ context.Context, first, _ uint) (materialdomain.Material, error) {
			switch first {
			case 3:
				return materialdomain.Material{ID: 9, Name: "mud", Price: 250, MixTime: 100, Type: "liquid", Logo: logo, SoldCount: 14}, nil
			case 5:
				return materialdomain.Material{ID: 10, Name: "ready", Price: 40, MixTime: 0, Type: "solid"}, nil
			default:
				return materialdomain.Material{}, notFoundMaterial()
			}
		}
		d.favorite.findFavoriteIDsFn = func(_ context.Context, uid uint) (map[uint]bool, error) {
			if uid != userID {
				t.Fatalf("FindFavoriteIDs(%d), want %d", uid, userID)
			}
			return map[uint]bool{9: true}, nil
		}

		resp, err := d.svc.Mixes(context.Background(), userID)
		if err != nil || len(resp.Mixes) != 3 {
			t.Fatalf("Mixes = %+v, %v; want 3 mixes", resp.Mixes, err)
		}
		u, n, r := resp.Mixes[0], resp.Mixes[1], resp.Mixes[2]

		if !u.IsNew || u.MaterialName != "" || u.MaterialID != 0 || u.MaterialLogo != nil || u.MaterialType != "" ||
			u.Favorite || u.SoldCount != 0 || u.MaterialPrice != 0 || u.MixerID != nil || u.DurationSeconds != 0 ||
			u.SuggestedPrice != 100 || u.MaxPrice != 120 ||
			!u.ReadyAt.Equal(legacyUnnamed.DateTime.Add(30*time.Second).UTC()) ||
			u.RemainingSeconds < 24 || u.RemainingSeconds > 30 || u.Username != "alice" {
			t.Fatalf("legacy unnamed mix = %+v", u)
		}
		if n.IsNew || n.MaterialName != "mud" || n.MaterialID != 9 || n.MaterialLogo == nil || *n.MaterialLogo != logo ||
			n.MaterialType != "liquid" || !n.Favorite || n.SoldCount != 14 || n.MaterialPrice != 250 ||
			n.SuggestedPrice != 0 || n.MaxPrice != 0 || n.MixerID == nil || *n.MixerID != 7 ||
			n.DurationSeconds != 24 || !n.ReadyAt.Equal(newNamed.DateTime.Add(24*time.Second).UTC()) ||
			n.RemainingSeconds < 23 || n.RemainingSeconds > 24 {
			t.Fatalf("new named mix = %+v", n)
		}
		if r.IsNew || r.MaterialID != 10 || r.RemainingSeconds != 0 || r.MixerID != nil || r.DurationSeconds != 0 ||
			!r.ReadyAt.Equal(legacyZero.DateTime.UTC()) || r.Favorite || r.MaterialPrice != 40 ||
			r.SuggestedPrice != 0 || r.MaxPrice != 0 {
			t.Fatalf("legacy zero-time mix = %+v", r)
		}
		for i := 1; i < len(d.log.calls); i++ {
			if d.log.calls[i] == "favorite.FindFavoriteIDs" && d.log.calls[i-1] == "favorite.FindFavoriteIDs" {
				t.Fatalf("favorites lookup must run once per export: %v", d.log.calls)
			}
		}
		favCalls := 0
		for _, c := range d.log.calls {
			if c == "favorite.FindFavoriteIDs" {
				favCalls++
			}
		}
		if favCalls != 1 {
			t.Fatalf("FindFavoriteIDs calls = %d, want 1: %v", favCalls, d.log.calls)
		}
	})

	t.Run("favorites lookup error propagates", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.getByUserIDFn = func(_ context.Context, uid uint) ([]mixdomain.Mix, error) {
			return []mixdomain.Mix{{ID: 1, UserID: uid, FirstIngredientID: 1, SecondIngredientID: 2}}, nil
		}
		d.favorite.findFavoriteIDsFn = func(context.Context, uint) (map[uint]bool, error) {
			return nil, errors.New("favorites down")
		}
		_, err := d.svc.Mixes(context.Background(), userID)
		requireErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	})

	t.Run("recipe lookup error propagates", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.getByUserIDFn = func(_ context.Context, uid uint) ([]mixdomain.Mix, error) {
			return []mixdomain.Mix{{ID: 1, UserID: uid, FirstIngredientID: 3, SecondIngredientID: 4}}, nil
		}
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{}, apperr.Conflict("recipe conflict", "recipe message")
		}
		_, err := d.svc.Mixes(context.Background(), userID)
		requireErr(t, err, apperr.KindConflict, "recipe conflict", "recipe message")
	})
}

func TestCheck(t *testing.T) {
	t.Run("zero id", func(t *testing.T) {
		d := newTestDeps()
		_, err := d.svc.Check(context.Background(), dto.CheckRequest{ID: 0}, 1)
		requireErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMixID, lang.MessageInvalidMixID)
		requireNoCalls(t, d)
	})

	t.Run("not found propagates", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mixdomain.Mix{}, notFoundMix() }
		_, err := d.svc.Check(context.Background(), dto.CheckRequest{ID: 9}, 1)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMixNotFound, lang.MessageMixNotFound)
		requireCalls(t, d, "mixer.FindByID")
	})

	t.Run("not owner is forbidden before lookups", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(_ context.Context, id uint) (mixdomain.Mix, error) {
			return mixdomain.Mix{ID: id, UserID: 2}, nil
		}
		_, err := d.svc.Check(context.Background(), dto.CheckRequest{ID: 9}, 1)
		requireErr(t, err, apperr.KindForbidden, lang.ErrorForbidden, lang.MessageForbidden)
		requireCalls(t, d, "mixer.FindByID")
	})

	t.Run("success carries mixer fields and meta", func(t *testing.T) {
		d := newTestDeps()
		dt := time.Now()
		mix := mixdomain.Mix{ID: 9, UserID: 1, FirstIngredientID: 3, SecondIngredientID: 4, Amount: 2, DateTime: dt, MixerID: 3, DurationSeconds: 15}
		logo := materialdomain.DefaultLogo("mud")
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{ID: 8, Name: "mud", Price: 300, MixTime: 50, Type: "gas", Logo: logo, SoldCount: 4}, nil
		}
		d.favorite.findFavoriteIDsFn = func(context.Context, uint) (map[uint]bool, error) {
			return map[uint]bool{8: true}, nil
		}
		resp, err := d.svc.Check(context.Background(), dto.CheckRequest{ID: 9}, 1)
		if err != nil {
			t.Fatalf("Check: %v", err)
		}
		if resp.ID != 9 || resp.MixerID == nil || *resp.MixerID != 3 || resp.DurationSeconds != 15 ||
			!resp.ReadyAt.Equal(dt.Add(15*time.Second).UTC()) || resp.MaterialID != 8 || resp.MaterialName != "mud" ||
			resp.MaterialType != "gas" || resp.MaterialLogo == nil || *resp.MaterialLogo != logo || !resp.Favorite ||
			resp.SoldCount != 4 || resp.MaterialPrice != 300 || resp.SuggestedPrice != 0 || resp.MaxPrice != 0 ||
			resp.RemainingSeconds != 15 || resp.Message != "" {
			t.Fatalf("Check = %+v", resp)
		}
		requireCalls(t, d, "mixer.FindByID", "user.FindUsernameByID", "material.FindNameByID",
			"material.FindNameByID", "material.FindByIngrID", "favorite.FindFavoriteIDs")
	})

	t.Run("unnamed mix carries suggested and max price from ingredients", func(t *testing.T) {
		d := newTestDeps()
		dt := time.Now()
		mix := mixdomain.Mix{ID: 9, UserID: 1, FirstIngredientID: 2, SecondIngredientID: 1, Amount: 2, DateTime: dt}
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
		resp, err := d.svc.Check(context.Background(), dto.CheckRequest{ID: 9}, 1)
		if err != nil {
			t.Fatalf("Check: %v", err)
		}
		// dirt 15 + water 5 at discovery 30s → suggested 100, max 120.
		if !resp.IsNew || resp.SuggestedPrice != 100 || resp.MaxPrice != 120 ||
			resp.MaterialPrice != 0 || resp.MaterialID != 0 || resp.MaterialLogo != nil || resp.SoldCount != 0 ||
			!resp.ReadyAt.Equal(dt.Add(30*time.Second).UTC()) {
			t.Fatalf("unnamed Check = %+v, want suggested 100 max 120 and zero meta", resp)
		}
		requireCalls(t, d, "mixer.FindByID", "user.FindUsernameByID", "material.FindNameByID",
			"material.FindNameByID", "material.FindByIngrID", "material.FindByID", "material.FindByID")
	})
}

func TestMixResponse(t *testing.T) {
	t.Run("ownership forbidden before any lookup", func(t *testing.T) {
		d := newTestDeps()
		_, err := d.svc.mixResponse(context.Background(), mixdomain.Mix{ID: 1, UserID: 2}, 1)
		requireErr(t, err, apperr.KindForbidden, lang.ErrorForbidden, lang.MessageForbidden)
		requireNoCalls(t, d)
	})

	t.Run("non-NotFound recipe error keeps apperr", func(t *testing.T) {
		d := newTestDeps()
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{}, apperr.Conflict("custom conflict", "custom message")
		}
		_, err := d.svc.mixResponse(context.Background(), mixdomain.Mix{ID: 4, UserID: 1}, 1)
		requireErr(t, err, apperr.KindConflict, "custom conflict", "custom message")
	})

	t.Run("ingredient name error propagates", func(t *testing.T) {
		d := newTestDeps()
		d.material.findNameByIDFn = func(context.Context, uint) (string, error) {
			return "", apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
		}
		_, err := d.svc.mixResponse(context.Background(), mixdomain.Mix{ID: 4, UserID: 1}, 1)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
	})

	t.Run("unnamed same ingredient fetches price once", func(t *testing.T) {
		d := newTestDeps()
		d.material.findByIDFn = func(_ context.Context, id uint) (materialdomain.Material, error) {
			if id != 3 {
				t.Fatalf("FindByID(%d), want 3", id)
			}
			return materialdomain.Material{ID: 3, Name: "salt", Price: 20}, nil
		}
		resp, err := d.svc.mixResponse(context.Background(), mixdomain.Mix{ID: 4, UserID: 1, FirstIngredientID: 3, SecondIngredientID: 3}, 1)
		if err != nil {
			t.Fatalf("mixResponse: %v", err)
		}
		// price 20 twice at 30s → suggested 40*2+60=140, max 40*3+60=180.
		if !resp.IsNew || resp.SuggestedPrice != 140 || resp.MaxPrice != 180 || resp.MaterialPrice != 0 {
			t.Fatalf("unnamed response = %+v, want suggested 140 max 180", resp)
		}
		requireCalls(t, d, "user.FindUsernameByID", "material.FindNameByID", "material.FindNameByID",
			"material.FindByIngrID", "material.FindByID")
	})

	t.Run("unnamed ingredient price NotFound propagates without favorites lookup", func(t *testing.T) {
		d := newTestDeps()
		d.material.findByIDFn = func(_ context.Context, id uint) (materialdomain.Material, error) {
			if id == 1 {
				return materialdomain.Material{ID: 1, Price: 5}, nil
			}
			return materialdomain.Material{}, notFoundMaterial()
		}
		_, err := d.svc.mixResponse(context.Background(), mixdomain.Mix{ID: 4, UserID: 1, FirstIngredientID: 1, SecondIngredientID: 2}, 1)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
		requireCalls(t, d, "user.FindUsernameByID", "material.FindNameByID", "material.FindNameByID",
			"material.FindByIngrID", "material.FindByID", "material.FindByID")
	})

	t.Run("named response sets material_price and omits price bounds", func(t *testing.T) {
		d := newTestDeps()
		logo := materialdomain.DefaultLogo("mud")
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{ID: 8, Name: "mud", Price: 175, MixTime: 30, Type: "solid", Logo: logo, SoldCount: 2}, nil
		}
		resp, err := d.svc.mixResponse(context.Background(), mixdomain.Mix{ID: 4, UserID: 1, FirstIngredientID: 1, SecondIngredientID: 2}, 1)
		if err != nil {
			t.Fatalf("mixResponse: %v", err)
		}
		if resp.IsNew || resp.MaterialPrice != 175 || resp.SuggestedPrice != 0 || resp.MaxPrice != 0 {
			t.Fatalf("named response = %+v, want material_price 175 and zero bounds", resp)
		}
		requireCalls(t, d, "user.FindUsernameByID", "material.FindNameByID", "material.FindNameByID",
			"material.FindByIngrID", "favorite.FindFavoriteIDs")
	})
}
