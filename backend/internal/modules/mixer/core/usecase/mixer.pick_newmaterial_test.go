package usecase

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/internal/modules/mixer/core/dto"
	mixdomain "chem-factory/internal/modules/mixer/domain"
	userdomain "chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

func TestPick(t *testing.T) {
	const userID uint = 3
	readyMix := func() mixdomain.Mix {
		return mixdomain.Mix{ID: 11, UserID: userID, FirstIngredientID: 1, SecondIngredientID: 2, Amount: 2, DateTime: time.Now().Add(-time.Minute)}
	}
	namedMaterial := func(context.Context, uint, uint) (materialdomain.Material, error) {
		return materialdomain.Material{ID: 8, Name: "mud", MixTime: 30}, nil
	}

	t.Run("zero id", func(t *testing.T) {
		d := newTestDeps()
		_, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 0}, userID)
		requireErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMixID, lang.MessageInvalidMixID)
		requireNoCalls(t, d)
	})

	t.Run("not owner is forbidden before material lookup", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(_ context.Context, id uint) (mixdomain.Mix, error) {
			return mixdomain.Mix{ID: id, UserID: 99}, nil
		}
		_, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
		requireErr(t, err, apperr.KindForbidden, lang.ErrorForbidden, lang.MessageForbidden)
		requireCalls(t, d, "mixer.FindByID")
	})

	t.Run("undiscovered recipe returns 200 without tx", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return readyMix(), nil }
		resp, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
		if err != nil || resp.IsPicked || !resp.IsNew || resp.RemainingSeconds != 0 || resp.Message != lang.MessagePickNewMaterial {
			t.Fatalf("Pick = %+v, %v", resp, err)
		}
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID")
	})

	t.Run("material lookup error propagates", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return readyMix(), nil }
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{}, apperr.Conflict("lookup conflict", "lookup message")
		}
		_, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
		requireErr(t, err, apperr.KindConflict, "lookup conflict", "lookup message")
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
	})

	timerCases := []struct {
		name       string
		mixTime    int
		duration   int
		ago        time.Duration
		wantPicked bool
		minRem     int
		maxRem     int
	}{
		{"legacy named still mixing", 30, 0, 5 * time.Second, false, 24, 30},
		{"legacy named zero mix_time is ready", 0, 0, 0, true, 0, 0},
		{"stored duration overrides longer material time", 100, 5, 10 * time.Second, true, 0, 0},
		{"stored duration extends timer", 10, 60, 20 * time.Second, false, 38, 40},
	}
	for _, tc := range timerCases {
		t.Run("timer "+tc.name, func(t *testing.T) {
			d := newTestDeps()
			mix := mixdomain.Mix{ID: 11, UserID: userID, FirstIngredientID: 1, SecondIngredientID: 2, Amount: 2,
				DateTime: time.Now().Add(-tc.ago), MixerID: 4, DurationSeconds: tc.duration}
			d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
			d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
				return materialdomain.Material{ID: 8, Name: "mud", MixTime: tc.mixTime}, nil
			}
			resp, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
			if err != nil {
				t.Fatalf("Pick: %v", err)
			}
			if resp.IsPicked != tc.wantPicked || resp.IsNew {
				t.Fatalf("Pick = %+v, want picked=%v", resp, tc.wantPicked)
			}
			if tc.wantPicked {
				if d.tx.calls != 1 || resp.Message != lang.MessagePickSuccessfully || resp.RemainingSeconds != 0 {
					t.Fatalf("ready pick = %+v (tx %d)", resp, d.tx.calls)
				}
				return
			}
			if d.tx.calls != 0 || resp.Message != lang.MessagePickButRemaining || resp.RemainingSeconds < tc.minRem || resp.RemainingSeconds > tc.maxRem {
				t.Fatalf("mixing pick = %+v (tx %d), want remaining %d..%d", resp, d.tx.calls, tc.minRem, tc.maxRem)
			}
		})
	}

	t.Run("AddToSlots failure rolls back and grants no xp", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return readyMix(), nil }
		d.material.findByIngrIDFn = namedMaterial
		d.inventory.addToSlotsFn = func(context.Context, uint, uint, int, time.Time) error {
			return apperr.Conflict(lang.ErrorInventoryFull, lang.MessageInventoryFull)
		}
		_, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
		requireErr(t, err, apperr.KindConflict, lang.ErrorInventoryFull, lang.MessageInventoryFull)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "tx.begin", "mixer.DeleteByIDOwned",
			"inventory.AddToSlots", "tx.end")
		if len(d.user.updated) != 0 {
			t.Fatalf("updated users = %+v, want none", d.user.updated)
		}
	})

	t.Run("ready path executes tx in order and adds xp", func(t *testing.T) {
		d := newTestDeps()
		mix := readyMix()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
		d.material.findByIngrIDFn = namedMaterial
		d.mixer.deleteByIDOwnedFn = func(_ context.Context, id, uid uint) error {
			if id != mix.ID || uid != userID {
				t.Fatalf("DeleteByIDOwned(%d,%d), want (%d,%d)", id, uid, mix.ID, userID)
			}
			return nil
		}
		d.user.findByIDFn = func(_ context.Context, id uint) (userdomain.User, error) {
			return userdomain.User{ID: id, Username: "alice", XP: 990, Level: 1}, nil
		}
		before := time.Now()
		resp, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
		after := time.Now()
		if err != nil {
			t.Fatalf("Pick: %v", err)
		}
		requireCalls(t, d,
			"mixer.FindByID", "material.FindByIngrID", "tx.begin", "mixer.DeleteByIDOwned",
			"inventory.AddToSlots", "user.FindByID", "user.UpdateLevelXPByID", "tx.end")
		if len(d.inventory.added) != 1 {
			t.Fatalf("AddToSlots calls = %d, want 1", len(d.inventory.added))
		}
		if add := d.inventory.added[0]; add.userID != userID || add.materialID != 8 || add.amount != 2 || add.now.Before(before) || add.now.After(after) {
			t.Fatalf("AddToSlots = %+v, want user %d material 8 amount 2 and now", add, userID)
		}
		if len(d.user.updated) != 1 || d.user.updated[0].XP != 20 || d.user.updated[0].Level != 2 {
			t.Fatalf("updated users = %+v, want XP 20 level 2 (990+30)", d.user.updated)
		}
		if !resp.IsPicked || resp.IsNew || resp.RemainingSeconds != 0 || resp.Message != lang.MessagePickSuccessfully {
			t.Fatalf("unexpected response: %+v", resp)
		}
	})

	t.Run("lost delete race returns 404 and stops tx", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return readyMix(), nil }
		d.material.findByIngrIDFn = namedMaterial
		d.mixer.deleteByIDOwnedFn = func(context.Context, uint, uint) error { return notFoundMix() }
		_, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMixNotFound, lang.MessageMixNotFound)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "tx.begin", "mixer.DeleteByIDOwned", "tx.end")
	})

	t.Run("negative GetXP error is not swallowed", func(t *testing.T) {
		d := newTestDeps()
		mix := readyMix()
		mix.DurationSeconds = 0
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{ID: 8, MixTime: -5}, nil
		}
		_, err := d.svc.Pick(context.Background(), dto.PickRequest{ID: 11}, userID)
		if err == nil || apperr.KindOf(err) != apperr.KindInternal {
			t.Fatalf("error = %v (kind %s), want internal negative XP error", err, apperr.KindOf(err))
		}
		if len(d.user.updated) != 0 {
			t.Fatalf("UpdateLevelXPByID calls = %d, want 0", len(d.user.updated))
		}
		requireCalls(t, d,
			"mixer.FindByID", "material.FindByIngrID", "tx.begin", "mixer.DeleteByIDOwned",
			"inventory.AddToSlots", "user.FindByID", "tx.end")
	})
}

func TestNewMaterialValidationOrder(t *testing.T) {
	base := func() dto.NewMaterialRequest {
		return dto.NewMaterialRequest{MixID: 1, Name: "ok", Price: 10, MixTime: 10}
	}
	cases := []struct {
		name   string
		mutate func(*dto.NewMaterialRequest)
		want   string
	}{
		{"zero mix id beats all", func(r *dto.NewMaterialRequest) {
			*r = dto.NewMaterialRequest{MixID: 0, Name: "", Price: -1, MixTime: 0, Type: "bad"}
		}, lang.ErrorInvalidMixID},
		{"blank name", func(r *dto.NewMaterialRequest) { r.Name = "   "; r.Price = -1 }, lang.ErrorInvalidMaterialName},
		{"long name in runes", func(r *dto.NewMaterialRequest) { r.Name = strings.Repeat("a", 51) }, lang.ErrorInvalidMaterialName},
		{"negative price", func(r *dto.NewMaterialRequest) { r.Price = -1; r.Type = "bad" }, lang.ErrorInvalidMaterialPrice},
		{"zero price", func(r *dto.NewMaterialRequest) { r.Price = 0; r.Type = "bad" }, lang.ErrorInvalidMaterialPrice},
		{"price too high", func(r *dto.NewMaterialRequest) { r.Price = 1_000_001 }, lang.ErrorInvalidMaterialPrice},
		{"mix time zero", func(r *dto.NewMaterialRequest) { r.MixTime = 0; r.Type = "bad" }, lang.ErrorInvalidMaterialMixTime},
		{"mix time too high", func(r *dto.NewMaterialRequest) { r.MixTime = 3601 }, lang.ErrorInvalidMaterialMixTime},
		{"invalid type before logo", func(r *dto.NewMaterialRequest) { r.Type = "plasma"; r.Logo = json.RawMessage(`[["#ffffff"]]`) }, lang.ErrorInvalidMaterialType},
		{"invalid logo shape", func(r *dto.NewMaterialRequest) { r.Logo = json.RawMessage(`[["#ffffff"]]`) }, lang.ErrorInvalidMaterialLogo},
		{"invalid logo cell", func(r *dto.NewMaterialRequest) { r.Logo = json.RawMessage(`"not-a-grid"`) }, lang.ErrorInvalidMaterialLogo},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			d := newTestDeps()
			req := base()
			tc.mutate(&req)
			_, err := d.svc.NewMaterial(context.Background(), req, 1)
			requireErr(t, err, apperr.KindBadRequest, tc.want, "")
			requireNoCalls(t, d)
		})
	}

	t.Run("fifty multibyte runes, minimum price and absent logo pass validation", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mixdomain.Mix{}, notFoundMix() }
		_, err := d.svc.NewMaterial(context.Background(), dto.NewMaterialRequest{
			MixID: 1, Name: strings.Repeat("é", 50), Price: 1, MixTime: 1,
		}, 1)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMixNotFound, lang.MessageMixNotFound)
		requireCalls(t, d, "mixer.FindByID")
	})

	t.Run("price zero is rejected before any repo call even with valid mix id", func(t *testing.T) {
		d := newTestDeps()
		_, err := d.svc.NewMaterial(context.Background(), dto.NewMaterialRequest{
			MixID: 1, Name: "ok", Price: 0, MixTime: 30,
		}, 1)
		requireErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMaterialPrice, lang.MessageInvalidMaterialPrice)
		requireNoCalls(t, d)
	})
}

func TestNewMaterialAuthorizationAndConflicts(t *testing.T) {
	request := dto.NewMaterialRequest{MixID: 12, Name: "new mud", Price: 100, MixTime: 30}
	ownedMix := func(_ context.Context, id uint) (mixdomain.Mix, error) {
		return mixdomain.Mix{ID: id, UserID: 1, FirstIngredientID: 2, SecondIngredientID: 5}, nil
	}

	t.Run("mix not found propagates", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mixdomain.Mix{}, notFoundMix() }
		_, err := d.svc.NewMaterial(context.Background(), request, 1)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMixNotFound, lang.MessageMixNotFound)
		requireCalls(t, d, "mixer.FindByID")
	})

	t.Run("not owner is forbidden before recipe lookup", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(_ context.Context, id uint) (mixdomain.Mix, error) {
			return mixdomain.Mix{ID: id, UserID: 2, FirstIngredientID: 2, SecondIngredientID: 5}, nil
		}
		_, err := d.svc.NewMaterial(context.Background(), request, 1)
		requireErr(t, err, apperr.KindForbidden, lang.ErrorForbidden, lang.MessageForbidden)
		requireCalls(t, d, "mixer.FindByID")
	})

	t.Run("already named recipe is 409 without tx", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{ID: 20, Name: "mud"}, nil
		}
		_, err := d.svc.NewMaterial(context.Background(), request, 1)
		requireErr(t, err, apperr.KindConflict, lang.ErrorMixAlreadyNamed, lang.MessageMixAlreadyNamed)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID")
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
	})

	t.Run("recipe lookup error propagates", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{}, apperr.Conflict("recipe conflict", "recipe message")
		}
		_, err := d.svc.NewMaterial(context.Background(), request, 1)
		requireErr(t, err, apperr.KindConflict, "recipe conflict", "recipe message")
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
	})

	t.Run("duplicate name from repo add is 409 and stops tx", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		d.material.addFn = func(context.Context, *materialdomain.Material) error {
			return apperr.Conflict(lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
		}
		_, err := d.svc.NewMaterial(context.Background(), request, 1)
		requireErr(t, err, apperr.KindConflict, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID",
			"material.FindByID", "material.FindByID",
			"tx.begin", "material.Add", "tx.end")
	})

	t.Run("already named recipe conflict beats ingredient price lookup and bounds", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			return materialdomain.Material{ID: 20, Name: "mud"}, nil
		}
		req := request
		req.Price = 1_000_000
		_, err := d.svc.NewMaterial(context.Background(), req, 1)
		requireErr(t, err, apperr.KindConflict, lang.ErrorMixAlreadyNamed, lang.MessageMixAlreadyNamed)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID")
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
	})

	t.Run("ingredient lookup error propagates before tx", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		d.material.findByIDFn = func(_ context.Context, id uint) (materialdomain.Material, error) {
			if id == 2 {
				return materialdomain.Material{}, notFoundMaterial()
			}
			t.Fatalf("FindByID(%d) must not run after first ingredient error", id)
			return materialdomain.Material{}, nil
		}
		_, err := d.svc.NewMaterial(context.Background(), request, 1)
		requireErr(t, err, apperr.KindNotFound, lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "material.FindByID")
		if d.tx.calls != 0 || len(d.material.added) != 0 {
			t.Fatalf("tx=%d added=%d, want none", d.tx.calls, len(d.material.added))
		}
	})

	t.Run("second ingredient lookup error propagates before tx", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		d.material.findByIDFn = func(_ context.Context, id uint) (materialdomain.Material, error) {
			if id == 5 {
				return materialdomain.Material{}, apperr.Internal(errors.New("db down"))
			}
			return materialdomain.Material{ID: id, Price: 15}, nil
		}
		_, err := d.svc.NewMaterial(context.Background(), request, 1)
		requireErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "material.FindByID", "material.FindByID")
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
	})

	t.Run("price above maxPrice is 400 before tx", func(t *testing.T) {
		// Ingredients id 2 (15) and id 5 (10) at mix_time 30 → max 135.
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		req := request
		req.Price = 136
		_, err := d.svc.NewMaterial(context.Background(), req, 1)
		requireErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMaterialPrice, lang.MessageInvalidMaterialPrice)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "material.FindByID", "material.FindByID")
		if d.tx.calls != 0 || len(d.material.added) != 0 || len(d.user.updated) != 0 {
			t.Fatalf("tx=%d added=%d updated=%d, want none", d.tx.calls, len(d.material.added), len(d.user.updated))
		}
	})

	t.Run("price above maxPrice uses request mix_time", func(t *testing.T) {
		// max = (15+10)*3 + 10*2 = 95; price 96 rejected while 95 succeeds.
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		req := request
		req.MixTime = 10
		req.Price = 96
		_, err := d.svc.NewMaterial(context.Background(), req, 1)
		requireErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMaterialPrice, lang.MessageInvalidMaterialPrice)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "material.FindByID", "material.FindByID")
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
	})

	t.Run("same ingredient id fetches its price once for bounds", func(t *testing.T) {
		// Same ingredient id 5 (price 10) at mix_time 30 → max 120; price 121 rejected.
		d := newTestDeps()
		d.mixer.findByIDFn = func(_ context.Context, id uint) (mixdomain.Mix, error) {
			return mixdomain.Mix{ID: id, UserID: 1, FirstIngredientID: 5, SecondIngredientID: 5}, nil
		}
		req := request
		req.Price = 121
		_, err := d.svc.NewMaterial(context.Background(), req, 1)
		requireErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMaterialPrice, lang.MessageInvalidMaterialPrice)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "material.FindByID")
		if d.tx.calls != 0 {
			t.Fatalf("WithTx calls = %d, want 0", d.tx.calls)
		}
	})

	t.Run("price equal to maxPrice passes bounds into tx", func(t *testing.T) {
		// Ingredients 15 + 10 at mix_time 30 → max 135; price 135 accepted.
		d := newTestDeps()
		d.mixer.findByIDFn = ownedMix
		d.material.addFn = func(context.Context, *materialdomain.Material) error {
			return apperr.Conflict(lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
		}
		req := request
		req.Price = 135
		_, err := d.svc.NewMaterial(context.Background(), req, 1)
		requireErr(t, err, apperr.KindConflict, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "material.FindByID", "material.FindByID",
			"tx.begin", "material.Add", "tx.end")
	})
}

func TestNewMaterialSuccess(t *testing.T) {
	const userID uint = 4

	t.Run("defaults: solid type, default logo, no favorite, untrimmed name, naming xp", func(t *testing.T) {
		d := newTestDeps()
		dt := time.Now()
		mix := mixdomain.Mix{ID: 12, UserID: userID, FirstIngredientID: 2, SecondIngredientID: 5, Amount: 1, DateTime: dt, MixerID: 3, DurationSeconds: 15}
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
		var stored materialdomain.Material
		d.material.addFn = func(_ context.Context, m *materialdomain.Material) error { m.ID = 20; stored = *m; return nil }
		lookups := 0
		d.material.findByIngrIDFn = func(_ context.Context, first, second uint) (materialdomain.Material, error) {
			lookups++
			if first != 2 || second != 5 {
				t.Fatalf("FindByIngrID(%d,%d), want (2,5)", first, second)
			}
			if stored.ID == 0 {
				return materialdomain.Material{}, notFoundMaterial()
			}
			return stored, nil
		}
		d.user.findByIDFn = func(_ context.Context, id uint) (userdomain.User, error) {
			return userdomain.User{ID: id, Username: "alice", Level: 1}, nil
		}
		resp, err := d.svc.NewMaterial(context.Background(), dto.NewMaterialRequest{
			MixID: 12, Name: "  new mud  ", Price: 100, MixTime: 30,
		}, userID)
		if err != nil {
			t.Fatalf("NewMaterial: %v", err)
		}
		requireCalls(t, d,
			"mixer.FindByID", "material.FindByIngrID",
			"material.FindByID", "material.FindByID",
			"tx.begin", "material.Add",
			"user.FindByID", "user.UpdateLevelXPByID", "tx.end",
			"user.FindUsernameByID", "material.FindNameByID", "material.FindNameByID", "material.FindByIngrID",
			"favorite.FindFavoriteIDs")
		if lookups != 2 {
			t.Fatalf("FindByIngrID calls = %d, want 2 (pre-check + response)", lookups)
		}
		// Ingredient prices: id 2 = 15, id 5 = 10; mix_time 30 → 30*5 + 25/2 = 162 XP.
		if wantXP := 162; wantXP != 30*5+(15+10)/2 {
			t.Fatalf("test expectation drift: naming xp = %d", wantXP)
		}
		if len(d.favorite.added) != 0 {
			t.Fatalf("favorite Add calls = %d, want 0", len(d.favorite.added))
		}
		if len(d.material.added) != 1 {
			t.Fatalf("material Add calls = %d, want 1", len(d.material.added))
		}
		wantLogo := materialdomain.DefaultLogo("  new mud  ")
		if got := d.material.added[0]; got.UserID != userID || got.FirstIngredientID != 2 || got.SecondIngredientID != 5 ||
			got.Name != "  new mud  " || got.Price != 100 || got.MixTime != 30 || got.Type != "solid" ||
			got.Logo != wantLogo || got.SoldCount != 0 {
			t.Fatalf("added material = %+v, want solid default-logo material with untrimmed name", got)
		}
		if len(d.user.updated) != 1 || d.user.updated[0].XP != 162 || d.user.updated[0].Level != 1 {
			t.Fatalf("updated users = %+v, want XP 162 level 1 (naming xp from ingredient prices + mix_time)", d.user.updated)
		}
		if resp.Message != lang.MessageMaterialNamedSuccessfully || resp.MaterialName != "  new mud  " || resp.IsNew ||
			resp.ID != 12 || resp.MaterialID != 20 || resp.MaterialType != "solid" || resp.MaterialLogo == nil ||
			*resp.MaterialLogo != wantLogo || resp.Favorite || resp.SoldCount != 0 || resp.MaterialPrice != 100 ||
			resp.SuggestedPrice != 0 || resp.MaxPrice != 0 || resp.MixerID == nil ||
			*resp.MixerID != 3 || resp.DurationSeconds != 15 || !resp.ReadyAt.Equal(dt.Add(15*time.Second).UTC()) {
			t.Fatalf("unexpected response: %+v", resp)
		}
		if len(d.inventory.consumes) != 0 || len(d.inventory.added) != 0 || len(d.mixer.added) != 0 {
			t.Fatalf("NewMaterial must not touch inventory or insert/delete mixes")
		}
	})

	t.Run("custom type, normalized logo and favorite flag", func(t *testing.T) {
		d := newTestDeps()
		mix := mixdomain.Mix{ID: 12, UserID: userID, FirstIngredientID: 2, SecondIngredientID: 5}
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
		var stored materialdomain.Material
		d.material.addFn = func(_ context.Context, m *materialdomain.Material) error { m.ID = 21; stored = *m; return nil }
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			if stored.ID == 0 {
				return materialdomain.Material{}, notFoundMaterial()
			}
			return stored, nil
		}
		d.favorite.findFavoriteIDsFn = func(context.Context, uint) (map[uint]bool, error) {
			return map[uint]bool{21: true}, nil
		}
		d.user.findByIDFn = func(_ context.Context, id uint) (userdomain.User, error) {
			return userdomain.User{ID: id, Username: "alice", Level: 1}, nil
		}
		logo, err := materialdomain.CanonicalLogoJSON(materialdomain.DefaultLogo("x"))
		if err != nil {
			t.Fatalf("CanonicalLogoJSON: %v", err)
		}
		upper := json.RawMessage(strings.ToUpper(logo))
		before := time.Now()
		resp, err := d.svc.NewMaterial(context.Background(), dto.NewMaterialRequest{
			MixID: 12, Name: "vapor", Price: 1, MixTime: 5, Type: "gas", Logo: upper, Favorite: true,
		}, userID)
		after := time.Now()
		if err != nil {
			t.Fatalf("NewMaterial: %v", err)
		}
		wantLogo := materialdomain.DefaultLogo("x")
		if len(d.material.added) != 1 {
			t.Fatalf("material Add calls = %d, want 1", len(d.material.added))
		}
		if got := d.material.added[0]; got.Type != "gas" || got.Logo != wantLogo || got.Price != 1 {
			t.Fatalf("added material = %+v, want type gas, price 1 and lowercased logo", got)
		}
		if len(d.favorite.added) != 1 {
			t.Fatalf("favorite Add calls = %d, want 1", len(d.favorite.added))
		}
		if fav := d.favorite.added[0]; fav.userID != userID || fav.materialID != 21 || fav.now.Before(before) || fav.now.After(after) {
			t.Fatalf("favorite Add = %+v, want user %d material 21 and now", fav, userID)
		}
		// Ingredient prices 15 + 10, mix_time 5 → 5*5 + 25/2 = 37 XP (price 1 does not matter).
		if len(d.user.updated) != 1 || d.user.updated[0].XP != 37 || d.user.updated[0].Level != 1 {
			t.Fatalf("updated users = %+v, want XP 37 level 1", d.user.updated)
		}
		if resp.Message != lang.MessageMaterialNamedSuccessfully || resp.MaterialType != "gas" || !resp.Favorite ||
			resp.MaterialLogo == nil || *resp.MaterialLogo != wantLogo || resp.MaterialID != 21 ||
			resp.MaterialPrice != 1 || resp.SuggestedPrice != 0 || resp.MaxPrice != 0 {
			t.Fatalf("unexpected response: %+v", resp)
		}
	})

	t.Run("naming xp ignores request price and caps at 5000", func(t *testing.T) {
		d := newTestDeps()
		mix := mixdomain.Mix{ID: 12, UserID: userID, FirstIngredientID: 2, SecondIngredientID: 5}
		d.mixer.findByIDFn = func(context.Context, uint) (mixdomain.Mix, error) { return mix, nil }
		var stored materialdomain.Material
		d.material.addFn = func(_ context.Context, m *materialdomain.Material) error { m.ID = 22; stored = *m; return nil }
		d.material.findByIngrIDFn = func(context.Context, uint, uint) (materialdomain.Material, error) {
			if stored.ID == 0 {
				return materialdomain.Material{}, notFoundMaterial()
			}
			return stored, nil
		}
		d.user.findByIDFn = func(_ context.Context, id uint) (userdomain.User, error) {
			return userdomain.User{ID: id, Username: "alice", Level: 1}, nil
		}
		// max = (15+10)*3 + 3600*2 = 7275; price 7275 accepted.
		resp, err := d.svc.NewMaterial(context.Background(), dto.NewMaterialRequest{
			MixID: 12, Name: "hot", Price: 7275, MixTime: 3600,
		}, userID)
		if err != nil {
			t.Fatalf("NewMaterial: %v", err)
		}
		// NamingXP(15, 10, 3600) = 18000 + 12 → capped 5000; level 1 user ends at XP 2000 level 3.
		if len(d.user.updated) != 1 || d.user.updated[0].XP != 2000 || d.user.updated[0].Level != 3 {
			t.Fatalf("updated users = %+v, want XP 2000 level 3 (capped 5000 xp)", d.user.updated)
		}
		if resp.MaterialPrice != 7275 || resp.SuggestedPrice != 0 || resp.MaxPrice != 0 {
			t.Fatalf("response = %+v, want material_price 7275 and no price bounds", resp)
		}
	})

	t.Run("favorite add failure propagates before xp update", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(_ context.Context, id uint) (mixdomain.Mix, error) {
			return mixdomain.Mix{ID: id, UserID: userID, FirstIngredientID: 2, SecondIngredientID: 5}, nil
		}
		d.favorite.addFn = func(context.Context, uint, uint, time.Time) error {
			return apperr.Internal(errors.New("favorites write failed"))
		}
		_, err := d.svc.NewMaterial(context.Background(), dto.NewMaterialRequest{
			MixID: 12, Name: "vapor", Price: 10, MixTime: 5, Favorite: true,
		}, userID)
		requireErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
		requireCalls(t, d, "mixer.FindByID", "material.FindByIngrID", "material.FindByID", "material.FindByID",
			"tx.begin", "material.Add", "favorite.Add", "tx.end")
		if len(d.user.updated) != 0 {
			t.Fatalf("updated users = %+v, want none", d.user.updated)
		}
	})

	t.Run("user update failure propagates", func(t *testing.T) {
		d := newTestDeps()
		d.mixer.findByIDFn = func(_ context.Context, id uint) (mixdomain.Mix, error) {
			return mixdomain.Mix{ID: id, UserID: userID, FirstIngredientID: 2, SecondIngredientID: 5}, nil
		}
		d.user.updateLevelXPByIDFn = func(context.Context, userdomain.User) error {
			return apperr.Internal(errors.New("update failed"))
		}
		_, err := d.svc.NewMaterial(context.Background(), dto.NewMaterialRequest{MixID: 12, Name: "vapor", Price: 1, MixTime: 5}, userID)
		requireErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	})
}
