package usecase

import (
	"context"
	"errors"
	"reflect"
	"testing"
	"time"

	"chem-factory/internal/modules/material/core/dto"
	"chem-factory/internal/modules/material/core/port"
	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

type recorder struct {
	calls []string
}

func (r *recorder) add(name string) { r.calls = append(r.calls, name) }

type favoriteCall struct {
	userID, materialID uint
	now                time.Time
}

type fakeMaterialRepo struct {
	rec *recorder

	materials map[uint]materialdomain.Material
	findErr   error

	finds []uint
}

func (f *fakeMaterialRepo) FindByID(_ context.Context, id uint) (materialdomain.Material, error) {
	f.rec.add("material.FindByID")
	f.finds = append(f.finds, id)
	if f.findErr != nil {
		return materialdomain.Material{}, f.findErr
	}
	material, ok := f.materials[id]
	if !ok {
		return materialdomain.Material{}, apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
	}
	return material, nil
}

type fakeFavoriteRepo struct {
	rec *recorder

	addErr    error
	removeErr error

	adds    []favoriteCall
	removes []favoriteCall
}

func (f *fakeFavoriteRepo) Add(_ context.Context, userID, materialID uint, now time.Time) error {
	f.rec.add("favorite.Add")
	f.adds = append(f.adds, favoriteCall{userID: userID, materialID: materialID, now: now})
	return f.addErr
}

func (f *fakeFavoriteRepo) Remove(_ context.Context, userID, materialID uint) error {
	f.rec.add("favorite.Remove")
	f.removes = append(f.removes, favoriteCall{userID: userID, materialID: materialID})
	return f.removeErr
}

var (
	_ port.MaterialRepository = (*fakeMaterialRepo)(nil)
	_ port.FavoriteRepository = (*fakeFavoriteRepo)(nil)
)

type fixture struct {
	rec       *recorder
	materials *fakeMaterialRepo
	favorites *fakeFavoriteRepo
	usecase   *materialUsecase
}

func newFixture() *fixture {
	rec := &recorder{}
	f := &fixture{
		rec: rec,
		materials: &fakeMaterialRepo{
			rec:       rec,
			materials: map[uint]materialdomain.Material{7: {ID: 7, Name: "weed"}},
		},
		favorites: &fakeFavoriteRepo{rec: rec},
	}
	f.usecase = NewMaterialUsecase(f.materials, f.favorites)
	return f
}

func assertCalls(t *testing.T, got []string, want ...string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("calls = %v, want %v", got, want)
	}
}

func assertAppErr(t *testing.T, err error, kind apperr.Kind, name, message string) {
	t.Helper()
	if err == nil {
		t.Fatalf("got nil error, want kind %s name %q", kind, name)
	}
	ae := apperr.From(err)
	if ae == nil {
		t.Fatalf("error %v does not wrap an apperr", err)
	}
	if ae.Kind != kind || ae.Name != name || ae.Message != message {
		t.Fatalf("error = kind %s name %q message %q, want kind %s name %q message %q",
			ae.Kind, ae.Name, ae.Message, kind, name, message)
	}
}

func TestAddFavorite(t *testing.T) {
	t.Run("success returns added flag and message", func(t *testing.T) {
		f := newFixture()
		before := time.Now()
		resp, err := f.usecase.AddFavorite(context.Background(), 42, 7)
		after := time.Now()

		if err != nil {
			t.Fatalf("AddFavorite: %v", err)
		}
		want := dto.FavoriteResponse{
			MaterialID: 7,
			Favorite:   true,
			Message:    lang.MessageFavoriteAddedSuccessfully,
		}
		if resp != want {
			t.Fatalf("response = %+v, want %+v", resp, want)
		}
		assertCalls(t, f.rec.calls, "material.FindByID", "favorite.Add")
		if !reflect.DeepEqual(f.materials.finds, []uint{7}) {
			t.Fatalf("FindByID ids = %v, want [7]", f.materials.finds)
		}
		if len(f.favorites.adds) != 1 || len(f.favorites.removes) != 0 {
			t.Fatalf("favorite calls = adds %v removes %v, want one add and no remove", f.favorites.adds, f.favorites.removes)
		}
		call := f.favorites.adds[0]
		if call.userID != 42 || call.materialID != 7 {
			t.Fatalf("favorite.Add args = user %d material %d, want user 42 material 7", call.userID, call.materialID)
		}
		if call.now.Before(before) || call.now.After(after) {
			t.Fatalf("favorite.Add now = %v, want within [%v, %v]", call.now, before, after)
		}
	})

	t.Run("repeat add is a success with the same response", func(t *testing.T) {
		f := newFixture()
		ctx := context.Background()

		first, err := f.usecase.AddFavorite(ctx, 42, 7)
		if err != nil {
			t.Fatalf("first AddFavorite: %v", err)
		}
		second, err := f.usecase.AddFavorite(ctx, 42, 7)
		if err != nil {
			t.Fatalf("second AddFavorite: %v", err)
		}
		if first != second {
			t.Fatalf("responses differ: first %+v second %+v", first, second)
		}
		if len(f.favorites.adds) != 2 {
			t.Fatalf("favorite.Add calls = %d, want 2", len(f.favorites.adds))
		}
	})

	t.Run("zero material id is rejected before any repo call", func(t *testing.T) {
		f := newFixture()
		resp, err := f.usecase.AddFavorite(context.Background(), 42, 0)
		assertAppErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMaterialID, lang.MessageInvalidMaterialID)
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls)
		if len(f.favorites.adds) != 0 {
			t.Fatalf("favorite.Add calls = %d, want 0", len(f.favorites.adds))
		}
	})

	t.Run("missing material returns 404 and never touches favorites", func(t *testing.T) {
		f := newFixture()
		resp, err := f.usecase.AddFavorite(context.Background(), 42, 999)
		assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls, "material.FindByID")
		if len(f.favorites.adds) != 0 || len(f.favorites.removes) != 0 {
			t.Fatalf("favorite calls = adds %v removes %v, want none", f.favorites.adds, f.favorites.removes)
		}
	})

	t.Run("material repo error propagates", func(t *testing.T) {
		f := newFixture()
		boom := errors.New("material boom")
		f.materials.findErr = boom

		resp, err := f.usecase.AddFavorite(context.Background(), 42, 7)
		if err != boom {
			t.Fatalf("err = %v, want propagated %v", err, boom)
		}
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls, "material.FindByID")
		if len(f.favorites.adds) != 0 {
			t.Fatalf("favorite.Add calls = %d, want 0", len(f.favorites.adds))
		}
	})

	t.Run("favorite repo error propagates", func(t *testing.T) {
		f := newFixture()
		boom := apperr.Internal(errors.New("favorite boom"))
		f.favorites.addErr = boom

		resp, err := f.usecase.AddFavorite(context.Background(), 42, 7)
		if err != boom {
			t.Fatalf("err = %v, want propagated %v", err, boom)
		}
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls, "material.FindByID", "favorite.Add")
	})
}

func TestRemoveFavorite(t *testing.T) {
	t.Run("success returns removed flag and message", func(t *testing.T) {
		f := newFixture()
		resp, err := f.usecase.RemoveFavorite(context.Background(), 42, 7)

		if err != nil {
			t.Fatalf("RemoveFavorite: %v", err)
		}
		want := dto.FavoriteResponse{
			MaterialID: 7,
			Favorite:   false,
			Message:    lang.MessageFavoriteRemovedSuccessfully,
		}
		if resp != want {
			t.Fatalf("response = %+v, want %+v", resp, want)
		}
		assertCalls(t, f.rec.calls, "material.FindByID", "favorite.Remove")
		if !reflect.DeepEqual(f.materials.finds, []uint{7}) {
			t.Fatalf("FindByID ids = %v, want [7]", f.materials.finds)
		}
		if len(f.favorites.removes) != 1 || len(f.favorites.adds) != 0 {
			t.Fatalf("favorite calls = adds %v removes %v, want one remove and no add", f.favorites.adds, f.favorites.removes)
		}
		call := f.favorites.removes[0]
		if call.userID != 42 || call.materialID != 7 {
			t.Fatalf("favorite.Remove args = user %d material %d, want user 42 material 7", call.userID, call.materialID)
		}
	})

	t.Run("repeat remove is a success with the same response", func(t *testing.T) {
		f := newFixture()
		ctx := context.Background()

		first, err := f.usecase.RemoveFavorite(ctx, 42, 7)
		if err != nil {
			t.Fatalf("first RemoveFavorite: %v", err)
		}
		second, err := f.usecase.RemoveFavorite(ctx, 42, 7)
		if err != nil {
			t.Fatalf("second RemoveFavorite: %v", err)
		}
		if first != second {
			t.Fatalf("responses differ: first %+v second %+v", first, second)
		}
		if len(f.favorites.removes) != 2 {
			t.Fatalf("favorite.Remove calls = %d, want 2", len(f.favorites.removes))
		}
	})

	t.Run("zero material id is rejected before any repo call", func(t *testing.T) {
		f := newFixture()
		resp, err := f.usecase.RemoveFavorite(context.Background(), 42, 0)
		assertAppErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidMaterialID, lang.MessageInvalidMaterialID)
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls)
		if len(f.favorites.removes) != 0 {
			t.Fatalf("favorite.Remove calls = %d, want 0", len(f.favorites.removes))
		}
	})

	t.Run("missing material returns 404 and never touches favorites", func(t *testing.T) {
		f := newFixture()
		resp, err := f.usecase.RemoveFavorite(context.Background(), 42, 999)
		assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls, "material.FindByID")
		if len(f.favorites.adds) != 0 || len(f.favorites.removes) != 0 {
			t.Fatalf("favorite calls = adds %v removes %v, want none", f.favorites.adds, f.favorites.removes)
		}
	})

	t.Run("material repo error propagates", func(t *testing.T) {
		f := newFixture()
		boom := errors.New("material boom")
		f.materials.findErr = boom

		resp, err := f.usecase.RemoveFavorite(context.Background(), 42, 7)
		if err != boom {
			t.Fatalf("err = %v, want propagated %v", err, boom)
		}
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls, "material.FindByID")
		if len(f.favorites.removes) != 0 {
			t.Fatalf("favorite.Remove calls = %d, want 0", len(f.favorites.removes))
		}
	})

	t.Run("favorite repo error propagates", func(t *testing.T) {
		f := newFixture()
		boom := apperr.Internal(errors.New("favorite boom"))
		f.favorites.removeErr = boom

		resp, err := f.usecase.RemoveFavorite(context.Background(), 42, 7)
		if err != boom {
			t.Fatalf("err = %v, want propagated %v", err, boom)
		}
		if resp != (dto.FavoriteResponse{}) {
			t.Fatalf("response = %+v, want zero value", resp)
		}
		assertCalls(t, f.rec.calls, "material.FindByID", "favorite.Remove")
	})
}
