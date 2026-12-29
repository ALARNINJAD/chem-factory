package sqlite_test

import (
	"context"
	"encoding/json"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"chem-factory/internal/modules/material/adapter/sqlite"
	"chem-factory/internal/modules/material/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"
	"gorm.io/gorm"
)

// newTestDB opens a temp SQLite database and migrates only the material
// module models, so the material adapter tests stay self-contained and do not
// depend on the full application migration or other modules' models.
func newTestDB(t *testing.T) *dbsqlite.Database {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("sqlite.New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("Close() error: %v", err)
		}
	})
	err = db.Extract(context.Background()).AutoMigrate(&sqlite.Material{}, &sqlite.MaterialFavorite{})
	if err != nil {
		t.Fatalf("AutoMigrate() error: %v", err)
	}
	return db
}

func newRepo(t *testing.T) (*sqlite.MaterialRepo, *dbsqlite.Database) {
	t.Helper()
	db := newTestDB(t)
	return sqlite.NewMaterialRepo(db), db
}

func rawMaterial(name string, price int) domain.Material {
	return domain.Material{Name: name, Price: price, Type: "solid", Logo: domain.DefaultLogo(name)}
}

func recipeMaterial(name string, first, second uint, price int) domain.Material {
	return domain.Material{
		FirstIngredientID:  first,
		SecondIngredientID: second,
		Name:               name,
		Price:              price,
		Type:               "solid",
		Logo:               domain.DefaultLogo(name),
	}
}

func mustAdd(t *testing.T, repo *sqlite.MaterialRepo, m domain.Material) {
	t.Helper()
	if err := repo.Add(context.Background(), &m); err != nil {
		t.Fatalf("Add(%+v) error: %v", m, err)
	}
}

func assertConflict(t *testing.T, err error, wantName, wantMessage string) {
	t.Helper()
	if err == nil {
		t.Fatalf("want conflict %q, got nil", wantName)
	}
	if got := apperr.KindOf(err); got != apperr.KindConflict {
		t.Errorf("KindOf(err) = %v, want %v (err: %v)", got, apperr.KindConflict, err)
	}
	ae := apperr.From(err)
	if ae.Name != wantName {
		t.Errorf("apperr.From(err).Name = %q, want %q", ae.Name, wantName)
	}
	if ae.Message != wantMessage {
		t.Errorf("apperr.From(err).Message = %q, want %q", ae.Message, wantMessage)
	}
	if !errors.Is(err, gorm.ErrDuplicatedKey) {
		t.Errorf("error chain does not include gorm.ErrDuplicatedKey: %v", err)
	}
}

func assertNotFound(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("want NotFound error, got nil")
	}
	if got := apperr.KindOf(err); got != apperr.KindNotFound {
		t.Errorf("KindOf(err) = %v, want %v (err: %v)", got, apperr.KindNotFound, err)
	}
	ae := apperr.From(err)
	if ae.Name != lang.ErrorMaterialNotFound {
		t.Errorf("apperr.From(err).Name = %q, want %q", ae.Name, lang.ErrorMaterialNotFound)
	}
	if ae.Message != lang.MessageMaterialNotFound {
		t.Errorf("apperr.From(err).Message = %q, want %q", ae.Message, lang.MessageMaterialNotFound)
	}
}

func assertInternal(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("want Internal error, got nil")
	}
	if got := apperr.KindOf(err); got != apperr.KindInternal {
		t.Errorf("KindOf(err) = %v, want %v (err: %v)", got, apperr.KindInternal, err)
	}
	ae := apperr.From(err)
	if ae.Name != lang.ErrorUnexpected {
		t.Errorf("apperr.From(err).Name = %q, want %q", ae.Name, lang.ErrorUnexpected)
	}
	if ae.Message != lang.MessageUnexpected {
		t.Errorf("apperr.From(err).Message = %q, want %q", ae.Message, lang.MessageUnexpected)
	}
	if ae.Cause == nil {
		t.Error("apperr.From(err).Cause = nil, want original error")
	}
}

func mustCanonicalLogo(t *testing.T, g dto.LogoGrid) string {
	t.Helper()
	raw, err := domain.CanonicalLogoJSON(g)
	if err != nil {
		t.Fatalf("CanonicalLogoJSON() error: %v", err)
	}
	return raw
}

func TestMaterialRepoAddSuccess(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	raw := rawMaterial("dirt", 5)
	mustAdd(t, repo, raw)

	recipe := domain.Material{
		UserID:             7,
		FirstIngredientID:  1,
		SecondIngredientID: 2,
		Name:               "iron",
		Price:              40,
		MixTime:            30,
		Type:               "solid",
		Logo:               domain.DefaultLogo("iron"),
	}
	mustAdd(t, repo, recipe)

	gotRaw, err := repo.FindByID(ctx, 1)
	if err != nil {
		t.Fatalf("FindByID(1) error: %v", err)
	}
	if gotRaw.Name != "dirt" || gotRaw.Price != 5 || gotRaw.UserID != 0 ||
		gotRaw.FirstIngredientID != 0 || gotRaw.SecondIngredientID != 0 || gotRaw.MixTime != 0 {
		t.Errorf("raw round-trip mismatch: %+v", gotRaw)
	}
	if gotRaw.Type != "solid" || gotRaw.Logo != domain.DefaultLogo("dirt") || gotRaw.SoldCount != 0 {
		t.Errorf("raw new fields mismatch: type=%q sold_count=%d logoMatch=%v", gotRaw.Type, gotRaw.SoldCount, gotRaw.Logo == domain.DefaultLogo("dirt"))
	}

	gotRecipe, err := repo.FindByID(ctx, 2)
	if err != nil {
		t.Fatalf("FindByID(2) error: %v", err)
	}
	want := domain.Material{
		ID:                 2,
		UserID:             7,
		FirstIngredientID:  1,
		SecondIngredientID: 2,
		Name:               "iron",
		Price:              40,
		MixTime:            30,
		Type:               "solid",
		Logo:               domain.DefaultLogo("iron"),
		SoldCount:          0,
	}
	if gotRecipe != want {
		t.Errorf("recipe round-trip = %+v, want %+v", gotRecipe, want)
	}
}

func TestMaterialRepoAddSetsID(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	first := rawMaterial("dirt", 5)
	if first.ID != 0 {
		t.Fatalf("precondition: ID = %d, want 0", first.ID)
	}
	if err := repo.Add(ctx, &first); err != nil {
		t.Fatalf("Add(first) error: %v", err)
	}
	if first.ID != 1 {
		t.Errorf("first.ID after Add = %d, want 1", first.ID)
	}

	second := recipeMaterial("iron", 1, 2, 40)
	if err := repo.Add(ctx, &second); err != nil {
		t.Fatalf("Add(second) error: %v", err)
	}
	if second.ID != 2 {
		t.Errorf("second.ID after Add = %d, want 2", second.ID)
	}

	// A rejected duplicate must not clobber the caller's ID.
	dup := recipeMaterial("iron", 3, 4, 50)
	dup.ID = 77
	err := repo.Add(ctx, &dup)
	assertConflict(t, err, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
	if dup.ID != 77 {
		t.Errorf("dup.ID after failed Add = %d, want unchanged 77", dup.ID)
	}
}

func TestMaterialRepoAddNilIsInternal(t *testing.T) {
	repo, _ := newRepo(t)
	err := repo.Add(context.Background(), nil)
	assertInternal(t, err)

	all, allErr := repo.All(context.Background())
	if allErr != nil {
		t.Fatalf("All() error: %v", allErr)
	}
	if len(all) != 0 {
		t.Errorf("len(All()) = %d, want 0", len(all))
	}
}

func TestMaterialRepoAddUppercaseLogoStoredCanonical(t *testing.T) {
	ctx := context.Background()
	repo, db := newRepo(t)

	lower := domain.DefaultLogo("dirt")
	var upper dto.LogoGrid
	for r := range upper {
		for c := range upper[r] {
			upper[r][c] = strings.ToUpper(lower[r][c])
		}
	}
	if upper == lower {
		t.Fatal("precondition: uppercased logo must differ from lowercase logo")
	}

	m := domain.Material{Name: "dirt", Price: 5, Type: "solid", Logo: upper}
	if err := repo.Add(ctx, &m); err != nil {
		t.Fatalf("Add() error: %v", err)
	}

	var stored string
	if err := db.DB().Raw("SELECT logo FROM materials WHERE id = ?", m.ID).Scan(&stored).Error; err != nil {
		t.Fatalf("select stored logo error: %v", err)
	}
	if want := mustCanonicalLogo(t, lower); stored != want {
		t.Errorf("stored logo = %s, want canonical lowercase %s", stored, want)
	}
	if strings.ToLower(stored) != stored {
		t.Errorf("stored logo is not lowercase: %s", stored)
	}

	got, err := repo.FindByID(ctx, m.ID)
	if err != nil {
		t.Fatalf("FindByID() error: %v", err)
	}
	if got.Logo != lower {
		t.Errorf("FindByID().Logo = %v, want lowercase grid", got.Logo)
	}
}

func TestMaterialRepoNewColumnsRoundTrip(t *testing.T) {
	ctx := context.Background()
	repo, db := newRepo(t)

	m := domain.Material{
		UserID:             3,
		FirstIngredientID:  1,
		SecondIngredientID: 2,
		Name:               "steam",
		Price:              12,
		MixTime:            30,
		Type:               "gas",
		Logo:               domain.DefaultLogo("warm_air"),
		SoldCount:          4,
	}
	if err := repo.Add(ctx, &m); err != nil {
		t.Fatalf("Add() error: %v", err)
	}
	want := m
	want.ID = 1

	t.Run("FindByID", func(t *testing.T) {
		got, err := repo.FindByID(ctx, 1)
		if err != nil {
			t.Fatalf("FindByID() error: %v", err)
		}
		if got != want {
			t.Errorf("FindByID() = %+v, want %+v", got, want)
		}
	})

	t.Run("FindByIngrID", func(t *testing.T) {
		got, err := repo.FindByIngrID(ctx, 1, 2)
		if err != nil {
			t.Fatalf("FindByIngrID() error: %v", err)
		}
		if got != want {
			t.Errorf("FindByIngrID() = %+v, want %+v", got, want)
		}
	})

	t.Run("Get and All", func(t *testing.T) {
		got, err := repo.Get(ctx)
		if err != nil {
			t.Fatalf("Get() error: %v", err)
		}
		if len(got) != 1 || got[0] != want {
			t.Errorf("Get() = %+v, want [%+v]", got, want)
		}
		all, err := repo.All(ctx)
		if err != nil {
			t.Fatalf("All() error: %v", err)
		}
		if len(all) != 1 || all[0] != want {
			t.Errorf("All() = %+v, want [%+v]", all, want)
		}
	})

	t.Run("scalar lookups unchanged", func(t *testing.T) {
		name, err := repo.FindNameByID(ctx, 1)
		if err != nil || name != "steam" {
			t.Errorf("FindNameByID() = %q, %v; want steam, nil", name, err)
		}
		price, err := repo.FindPriceByID(ctx, 1)
		if err != nil || price != 12 {
			t.Errorf("FindPriceByID() = %d, %v; want 12, nil", price, err)
		}
		id, err := repo.FindIDByName(ctx, "steam")
		if err != nil || id != 1 {
			t.Errorf("FindIDByName() = %d, %v; want 1, nil", id, err)
		}
	})

	t.Run("stored columns are exact", func(t *testing.T) {
		var row struct {
			Type      string
			Logo      string
			SoldCount int
		}
		err := db.DB().Raw("SELECT type, logo, sold_count FROM materials WHERE id = ?", 1).Scan(&row).Error
		if err != nil {
			t.Fatalf("select stored columns error: %v", err)
		}
		if row.Type != "gas" || row.SoldCount != 4 {
			t.Errorf("stored type=%q sold_count=%d, want gas / 4", row.Type, row.SoldCount)
		}
		if wantLogo := mustCanonicalLogo(t, domain.DefaultLogo("warm_air")); row.Logo != wantLogo {
			t.Errorf("stored logo = %s, want %s", row.Logo, wantLogo)
		}
	})
}

func TestMaterialRepoAddEmptyTypeUsesSolidDefault(t *testing.T) {
	ctx := context.Background()
	repo, db := newRepo(t)

	m := domain.Material{Name: "dirt", Price: 5, Logo: domain.DefaultLogo("dirt")}
	if err := repo.Add(ctx, &m); err != nil {
		t.Fatalf("Add() error: %v", err)
	}

	var storedType string
	if err := db.DB().Raw("SELECT type FROM materials WHERE id = ?", m.ID).Scan(&storedType).Error; err != nil {
		t.Fatalf("select stored type error: %v", err)
	}
	if storedType != "solid" {
		t.Errorf("stored type = %q, want %q", storedType, "solid")
	}

	got, err := repo.FindByID(ctx, m.ID)
	if err != nil {
		t.Fatalf("FindByID() error: %v", err)
	}
	if got.Type != "solid" {
		t.Errorf("FindByID().Type = %q, want %q", got.Type, "solid")
	}
}

func TestMaterialRepoInvalidStoredLogoIsInternal(t *testing.T) {
	ctx := context.Background()

	rows9x10 := make([][]string, 9)
	for i := range rows9x10 {
		rows9x10[i] = make([]string, 10)
		for j := range rows9x10[i] {
			rows9x10[i][j] = "#7c5cff"
		}
	}
	rows9x10JSON, err := json.Marshal(rows9x10)
	if err != nil {
		t.Fatalf("marshal 9x10 fixture: %v", err)
	}

	badColor := domain.DefaultLogo("dirt")
	badColor[4][6] = "#zzzzzz"
	badColorJSON, err := json.Marshal(badColor)
	if err != nil {
		t.Fatalf("marshal bad color fixture: %v", err)
	}

	var zeroGridJSON [][]string
	zeroGridJSON = make([][]string, 10)
	for i := range zeroGridJSON {
		zeroGridJSON[i] = make([]string, 10)
	}
	zeroGridRaw, err := json.Marshal(zeroGridJSON)
	if err != nil {
		t.Fatalf("marshal zero grid fixture: %v", err)
	}

	cases := []struct {
		name string
		logo string
	}{
		{"empty string (unbackfilled row)", ""},
		{"json null", "null"},
		{"not an array", "{}"},
		{"empty array", "[]"},
		{"9 rows", string(rows9x10JSON)},
		{"bad color", string(badColorJSON)},
		{"zero grid", string(zeroGridRaw)},
		{"truncated json", `[["#7c5cff"`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo, db := newRepo(t)
			if err := repo.Add(ctx, &domain.Material{Name: "dirt", Price: 5, Type: "solid", Logo: domain.DefaultLogo("dirt")}); err != nil {
				t.Fatalf("setup Add() error: %v", err)
			}
			if err := db.DB().Exec("UPDATE materials SET logo = ? WHERE id = ?", tc.logo, 1).Error; err != nil {
				t.Fatalf("corrupt stored logo error: %v", err)
			}

			_, err := repo.FindByID(ctx, 1)
			assertInternal(t, err)

			_, err = repo.Get(ctx)
			assertInternal(t, err)

			_, err = repo.All(ctx)
			assertInternal(t, err)
		})
	}

	t.Run("FindByIngrID with corrupt logo", func(t *testing.T) {
		repo, db := newRepo(t)
		recipe := recipeMaterial("iron", 1, 2, 40)
		if err := repo.Add(ctx, &recipe); err != nil {
			t.Fatalf("setup Add() error: %v", err)
		}
		if err := db.DB().Exec("UPDATE materials SET logo = '' WHERE id = ?", 1).Error; err != nil {
			t.Fatalf("corrupt stored logo error: %v", err)
		}
		_, err := repo.FindByIngrID(ctx, 1, 2)
		assertInternal(t, err)
	})
}

func TestMaterialRepoAddDuplicateName(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	mustAdd(t, repo, recipeMaterial("iron", 1, 2, 40))

	t.Run("same recipe", func(t *testing.T) {
		m := recipeMaterial("iron", 1, 2, 99)
		err := repo.Add(ctx, &m)
		assertConflict(t, err, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
	})

	t.Run("different recipe", func(t *testing.T) {
		m := recipeMaterial("iron", 3, 4, 99)
		err := repo.Add(ctx, &m)
		assertConflict(t, err, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
	})

	t.Run("raw material name", func(t *testing.T) {
		mustAdd(t, repo, rawMaterial("dirt", 5))
		m := recipeMaterial("dirt", 5, 6, 10)
		err := repo.Add(ctx, &m)
		assertConflict(t, err, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
	})

	t.Run("recipe name collides with raw", func(t *testing.T) {
		m := rawMaterial("iron", 1)
		err := repo.Add(ctx, &m)
		assertConflict(t, err, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
	})

	// Only the two successful inserts must exist.
	all, err := repo.All(ctx)
	if err != nil {
		t.Fatalf("All() error: %v", err)
	}
	if len(all) != 2 {
		t.Errorf("len(All()) = %d, want 2 (%+v)", len(all), all)
	}
}

func TestMaterialRepoAddDuplicateRecipe(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	mustAdd(t, repo, recipeMaterial("iron", 1, 2, 40))

	t.Run("different name", func(t *testing.T) {
		m := recipeMaterial("steel", 1, 2, 80)
		err := repo.Add(ctx, &m)
		assertConflict(t, err, lang.ErrorMixAlreadyNamed, lang.MessageMixAlreadyNamed)
	})

	t.Run("different name and price", func(t *testing.T) {
		m := recipeMaterial("bronze", 1, 2, 0)
		err := repo.Add(ctx, &m)
		assertConflict(t, err, lang.ErrorMixAlreadyNamed, lang.MessageMixAlreadyNamed)
	})

	all, err := repo.All(ctx)
	if err != nil {
		t.Fatalf("All() error: %v", err)
	}
	if len(all) != 1 || all[0].Name != "iron" {
		t.Errorf("All() = %+v, want only iron", all)
	}
}

func TestMaterialRepoAddRawMaterialsWithNullIngredientsDoNotConflict(t *testing.T) {
	ctx := context.Background()
	repo, db := newRepo(t)

	mustAdd(t, repo, rawMaterial("dirt", 5))
	mustAdd(t, repo, rawMaterial("weed", 3))
	mustAdd(t, repo, rawMaterial("water", 1))

	var nullCount int64
	err := db.DB().Raw("SELECT COUNT(*) FROM materials WHERE first_ingredient_id IS NULL AND second_ingredient_id IS NULL").Scan(&nullCount).Error
	if err != nil {
		t.Fatalf("count NULL ingredients error: %v", err)
	}
	if nullCount != 3 {
		t.Errorf("rows with NULL ingredients = %d, want 3", nullCount)
	}

	all, err := repo.All(ctx)
	if err != nil {
		t.Fatalf("All() error: %v", err)
	}
	if len(all) != 3 {
		t.Errorf("len(All()) = %d, want 3", len(all))
	}
	for _, m := range all {
		if m.FirstIngredientID != 0 || m.SecondIngredientID != 0 {
			t.Errorf("raw material %q has ingredients %d,%d; want 0,0", m.Name, m.FirstIngredientID, m.SecondIngredientID)
		}
		if m.Type != "solid" || m.SoldCount != 0 {
			t.Errorf("raw material %q has type=%q sold_count=%d; want solid / 0", m.Name, m.Type, m.SoldCount)
		}
		if err := domain.ValidateLogo(m.Logo); err != nil {
			t.Errorf("raw material %q has invalid logo: %v", m.Name, err)
		}
	}
}

func TestMaterialRepoAddInsideTx(t *testing.T) {
	ctx := context.Background()
	repo, db := newRepo(t)

	t.Run("probes see uncommitted row and tx commits", func(t *testing.T) {
		var first domain.Material
		var conflictErr error
		err := db.WithTx(ctx, func(ctx context.Context) error {
			first = recipeMaterial("iron", 1, 2, 40)
			if err := repo.Add(ctx, &first); err != nil {
				return err
			}
			dup := recipeMaterial("iron", 7, 8, 50)
			conflictErr = repo.Add(ctx, &dup)
			return nil
		})
		if err != nil {
			t.Fatalf("WithTx() error: %v", err)
		}
		assertConflict(t, conflictErr, lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
		if first.ID != 1 {
			t.Errorf("first.ID inside committed tx = %d, want 1", first.ID)
		}

		all, err := repo.All(ctx)
		if err != nil {
			t.Fatalf("All() error: %v", err)
		}
		if len(all) != 1 || all[0].Name != "iron" {
			t.Errorf("All() = %+v, want only the first iron", all)
		}
	})

	t.Run("conflict aborts tx and rolls back", func(t *testing.T) {
		err := db.WithTx(ctx, func(ctx context.Context) error {
			steel := recipeMaterial("steel", 3, 4, 60)
			if err := repo.Add(ctx, &steel); err != nil {
				return err
			}
			bronze := recipeMaterial("bronze", 3, 4, 70)
			return repo.Add(ctx, &bronze)
		})
		assertConflict(t, err, lang.ErrorMixAlreadyNamed, lang.MessageMixAlreadyNamed)

		all, err := repo.All(ctx)
		if err != nil {
			t.Fatalf("All() error: %v", err)
		}
		if len(all) != 1 {
			t.Errorf("len(All()) = %d, want 1 (rolled back steel must be absent)", len(all))
		}
	})

	t.Run("successful tx commits", func(t *testing.T) {
		err := db.WithTx(ctx, func(ctx context.Context) error {
			water := rawMaterial("water", 1)
			return repo.Add(ctx, &water)
		})
		if err != nil {
			t.Fatalf("WithTx(Add) error: %v", err)
		}
		all, err := repo.All(ctx)
		if err != nil {
			t.Fatalf("All() error: %v", err)
		}
		if len(all) != 2 {
			t.Errorf("len(All()) = %d, want 2", len(all))
		}
	})
}

func TestMaterialRepoAddInternalOnNonDuplicateDBError(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	badColor := domain.DefaultLogo("bad-color")
	badColor[4][6] = "#xyzxyz"

	cases := []struct {
		name string
		m    domain.Material
	}{
		{"negative price violates check", rawMaterial("bad-price", -1)},
		{"unordered ingredients violate check", recipeMaterial("unordered", 5, 2, 10)},
		{"invalid type violates check", domain.Material{Name: "bad-type", Price: 1, Type: "plasma", Logo: domain.DefaultLogo("bad-type")}},
		{"uppercase type violates check", domain.Material{Name: "upper-type", Price: 1, Type: "SOLID", Logo: domain.DefaultLogo("upper-type")}},
		{"negative sold count violates check", domain.Material{Name: "bad-sold", Price: 1, Type: "solid", Logo: domain.DefaultLogo("bad-sold"), SoldCount: -1}},
		{"zero logo is rejected defensively", domain.Material{Name: "zero-logo", Price: 1, Type: "solid"}},
		{"invalid logo color is rejected defensively", domain.Material{Name: "bad-color", Price: 1, Type: "solid", Logo: badColor}},
		{"negative mix time violates check", domain.Material{Name: "bad-mix-time", Price: 1, MixTime: -5, Type: "solid", Logo: domain.DefaultLogo("bad-mix-time")}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			m := tc.m
			err := repo.Add(ctx, &m)
			assertInternal(t, err)
			if m.ID != 0 {
				t.Errorf("ID after failed Add = %d, want 0", m.ID)
			}
		})
	}

	all, err := repo.All(ctx)
	if err != nil {
		t.Fatalf("All() error: %v", err)
	}
	if len(all) != 0 {
		t.Errorf("len(All()) = %d, want 0 after failed inserts", len(all))
	}
}

func TestMaterialRepoLookups(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	mustAdd(t, repo, rawMaterial("dirt", 5))
	recipe := domain.Material{
		UserID:             7,
		FirstIngredientID:  1,
		SecondIngredientID: 2,
		Name:               "iron",
		Price:              40,
		MixTime:            30,
		Type:               "solid",
		Logo:               domain.DefaultLogo("iron"),
	}
	mustAdd(t, repo, recipe)

	t.Run("FindByIngrID found", func(t *testing.T) {
		got, err := repo.FindByIngrID(ctx, 1, 2)
		if err != nil {
			t.Fatalf("FindByIngrID(1,2) error: %v", err)
		}
		want := recipe
		want.ID = 2
		if got != want {
			t.Errorf("FindByIngrID(1,2) = %+v, want %+v", got, want)
		}
	})

	t.Run("FindByIngrID not found", func(t *testing.T) {
		_, err := repo.FindByIngrID(ctx, 8, 9)
		assertNotFound(t, err)
	})

	t.Run("FindByIngrID does not match raw NULL rows", func(t *testing.T) {
		_, err := repo.FindByIngrID(ctx, 0, 0)
		assertNotFound(t, err)
	})

	t.Run("FindByID found", func(t *testing.T) {
		got, err := repo.FindByID(ctx, 1)
		if err != nil {
			t.Fatalf("FindByID(1) error: %v", err)
		}
		if got.Name != "dirt" || got.Price != 5 || !got.IsRaw() {
			t.Errorf("FindByID(1) = %+v, want raw dirt price 5", got)
		}
		if got.Type != "solid" || got.Logo != domain.DefaultLogo("dirt") || got.SoldCount != 0 {
			t.Errorf("FindByID(1) new fields = type:%q sold:%d, want solid/0 with default dirt logo", got.Type, got.SoldCount)
		}
	})

	t.Run("FindByID not found", func(t *testing.T) {
		_, err := repo.FindByID(ctx, 9999)
		assertNotFound(t, err)
	})

	t.Run("FindNameByID found", func(t *testing.T) {
		got, err := repo.FindNameByID(ctx, 2)
		if err != nil {
			t.Fatalf("FindNameByID(2) error: %v", err)
		}
		if got != "iron" {
			t.Errorf("FindNameByID(2) = %q, want %q", got, "iron")
		}
	})

	t.Run("FindNameByID not found", func(t *testing.T) {
		_, err := repo.FindNameByID(ctx, 9999)
		assertNotFound(t, err)
	})

	t.Run("FindPriceByID found", func(t *testing.T) {
		got, err := repo.FindPriceByID(ctx, 2)
		if err != nil {
			t.Fatalf("FindPriceByID(2) error: %v", err)
		}
		if got != 40 {
			t.Errorf("FindPriceByID(2) = %d, want 40", got)
		}
	})

	t.Run("FindPriceByID not found", func(t *testing.T) {
		_, err := repo.FindPriceByID(ctx, 9999)
		assertNotFound(t, err)
	})

	t.Run("FindIDByName found", func(t *testing.T) {
		got, err := repo.FindIDByName(ctx, "iron")
		if err != nil {
			t.Fatalf("FindIDByName(iron) error: %v", err)
		}
		if got != 2 {
			t.Errorf("FindIDByName(iron) = %d, want 2", got)
		}
	})

	t.Run("FindIDByName not found", func(t *testing.T) {
		_, err := repo.FindIDByName(ctx, "missing")
		assertNotFound(t, err)
	})

	t.Run("Get and All return every material in id order", func(t *testing.T) {
		got, err := repo.Get(ctx)
		if err != nil {
			t.Fatalf("Get() error: %v", err)
		}
		if len(got) != 2 || got[0].Name != "dirt" || got[1].Name != "iron" {
			t.Fatalf("Get() = %+v, want [dirt iron]", got)
		}
		all, err := repo.All(ctx)
		if err != nil {
			t.Fatalf("All() error: %v", err)
		}
		if len(all) != len(got) {
			t.Fatalf("len(All()) = %d, want %d", len(all), len(got))
		}
		for i := range got {
			if all[i] != got[i] {
				t.Errorf("All()[%d] = %+v, want %+v", i, all[i], got[i])
			}
		}
	})
}

func TestMaterialRepoGetAndAllEmpty(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	got, err := repo.Get(ctx)
	if err != nil {
		t.Fatalf("Get() error: %v", err)
	}
	if got == nil || len(got) != 0 {
		t.Errorf("Get() on empty table = %#v, want non-nil empty slice", got)
	}
	all, err := repo.All(ctx)
	if err != nil {
		t.Fatalf("All() error: %v", err)
	}
	if all == nil || len(all) != 0 {
		t.Errorf("All() on empty table = %#v, want non-nil empty slice", all)
	}
}

func TestMaterialRepoIncrementSoldCount(t *testing.T) {
	ctx := context.Background()
	repo, db := newRepo(t)

	mustAdd(t, repo, rawMaterial("dirt", 5))
	mustAdd(t, repo, rawMaterial("weed", 3))

	t.Run("initial value is zero", func(t *testing.T) {
		got, err := repo.FindSoldCountByID(ctx, 1)
		if err != nil {
			t.Fatalf("FindSoldCountByID(1) error: %v", err)
		}
		if got != 0 {
			t.Errorf("initial sold_count = %d, want 0", got)
		}
	})

	t.Run("increments accumulate per material", func(t *testing.T) {
		if err := repo.IncrementSoldCount(ctx, 1, 1); err != nil {
			t.Fatalf("IncrementSoldCount(1, 1) error: %v", err)
		}
		if got, err := repo.FindSoldCountByID(ctx, 1); err != nil || got != 1 {
			t.Fatalf("FindSoldCountByID(1) = %d, %v; want 1, nil", got, err)
		}
		if err := repo.IncrementSoldCount(ctx, 1, 4); err != nil {
			t.Fatalf("IncrementSoldCount(1, 4) error: %v", err)
		}
		if got, err := repo.FindSoldCountByID(ctx, 1); err != nil || got != 5 {
			t.Fatalf("FindSoldCountByID(1) = %d, %v; want 5, nil", got, err)
		}
		if got, err := repo.FindSoldCountByID(ctx, 2); err != nil || got != 0 {
			t.Fatalf("FindSoldCountByID(2) = %d, %v; want 0, nil (untouched)", got, err)
		}
		if got, err := repo.FindByID(ctx, 1); err != nil || got.SoldCount != 5 {
			t.Fatalf("FindByID(1).SoldCount = %d, %v; want 5, nil", got.SoldCount, err)
		}
	})

	t.Run("non-positive amount is Internal and writes nothing", func(t *testing.T) {
		for _, amount := range []int{0, -1, -100} {
			err := repo.IncrementSoldCount(ctx, 1, amount)
			assertInternal(t, err)
		}
		if got, err := repo.FindSoldCountByID(ctx, 1); err != nil || got != 5 {
			t.Fatalf("sold_count after rejected increments = %d, %v; want 5, nil", got, err)
		}
	})

	t.Run("missing material is NotFound", func(t *testing.T) {
		err := repo.IncrementSoldCount(ctx, 9999, 1)
		assertNotFound(t, err)
		err = repo.IncrementSoldCount(ctx, 0, 1)
		assertNotFound(t, err)
	})

	t.Run("inside tx reads the uncommitted value and commits", func(t *testing.T) {
		var inTx int
		err := db.WithTx(ctx, func(ctx context.Context) error {
			if err := repo.IncrementSoldCount(ctx, 1, 2); err != nil {
				return err
			}
			got, err := repo.FindSoldCountByID(ctx, 1)
			if err != nil {
				return err
			}
			inTx = got
			return nil
		})
		if err != nil {
			t.Fatalf("WithTx() error: %v", err)
		}
		if inTx != 7 {
			t.Errorf("sold_count inside tx = %d, want 7", inTx)
		}
		if got, err := repo.FindSoldCountByID(ctx, 1); err != nil || got != 7 {
			t.Fatalf("sold_count after commit = %d, %v; want 7, nil", got, err)
		}
	})

	t.Run("inside tx rolls back on error", func(t *testing.T) {
		sentinel := errors.New("rollback")
		err := db.WithTx(ctx, func(ctx context.Context) error {
			if err := repo.IncrementSoldCount(ctx, 1, 3); err != nil {
				return err
			}
			return sentinel
		})
		if !errors.Is(err, sentinel) {
			t.Fatalf("WithTx() error = %v, want sentinel", err)
		}
		if got, err := repo.FindSoldCountByID(ctx, 1); err != nil || got != 7 {
			t.Fatalf("sold_count after rollback = %d, %v; want 7, nil", got, err)
		}
	})
}

func TestMaterialRepoFindSoldCountByIDNotFound(t *testing.T) {
	ctx := context.Background()
	repo, _ := newRepo(t)

	_, err := repo.FindSoldCountByID(ctx, 9999)
	assertNotFound(t, err)

	mustAdd(t, repo, rawMaterial("dirt", 5))
	_, err = repo.FindSoldCountByID(ctx, 0)
	assertNotFound(t, err)
}

func TestMaterialRepoCheckConstraints(t *testing.T) {
	repo, db := newRepo(t)
	mustAdd(t, repo, rawMaterial("dirt", 5))
	validLogo := mustCanonicalLogo(t, domain.DefaultLogo("x"))

	t.Run("valid types are accepted", func(t *testing.T) {
		for i, typ := range []string{"solid", "gas", "liquid"} {
			name := "valid-" + typ
			err := db.DB().Exec(
				"INSERT INTO materials (name, price, type, logo) VALUES (?, ?, ?, ?)",
				name, 1+i, typ, validLogo,
			).Error
			if err != nil {
				t.Errorf("insert with type %q error: %v", typ, err)
			}
		}
	})

	t.Run("invalid types are rejected by check", func(t *testing.T) {
		for i, typ := range []string{"plasma", "SOLID", "Solid", "liquid ", ""} {
			name := "invalid-type-" + strings.ReplaceAll(typ, " ", "_")
			err := db.DB().Exec(
				"INSERT INTO materials (name, price, type, logo) VALUES (?, ?, ?, ?)",
				name, 100+i, typ, validLogo,
			).Error
			if err == nil {
				t.Errorf("insert with type %q succeeded, want CHECK violation", typ)
			}
		}
	})

	t.Run("negative sold_count is rejected by check", func(t *testing.T) {
		err := db.DB().Exec(
			"INSERT INTO materials (name, price, type, logo, sold_count) VALUES (?, ?, ?, ?, ?)",
			"neg-sold", 1, "solid", validLogo, -1,
		).Error
		if err == nil {
			t.Fatal("insert with sold_count = -1 succeeded, want CHECK violation")
		}
		err = db.DB().Exec("UPDATE materials SET sold_count = -1 WHERE name = ?", "dirt").Error
		if err == nil {
			t.Fatal("update sold_count = -1 succeeded, want CHECK violation")
		}
	})

	t.Run("column defaults for direct inserts", func(t *testing.T) {
		if err := db.DB().Exec("INSERT INTO materials (name, price) VALUES (?, ?)", "defaults", 2).Error; err != nil {
			t.Fatalf("insert with defaults error: %v", err)
		}
		var row struct {
			Type      string
			Logo      string
			SoldCount int
		}
		if err := db.DB().Raw("SELECT type, logo, sold_count FROM materials WHERE name = ?", "defaults").Scan(&row).Error; err != nil {
			t.Fatalf("select defaults error: %v", err)
		}
		if row.Type != "solid" || row.Logo != "" || row.SoldCount != 0 {
			t.Errorf("defaults = type:%q logo:%q sold_count:%d, want solid / \"\" / 0", row.Type, row.Logo, row.SoldCount)
		}
	})
}

func TestAutoMigrateCreatesPartialUniqueIngredientIndex(t *testing.T) {
	db := newTestDB(t)

	var indexSQL string
	err := db.DB().
		Raw("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'materials' AND name = 'idx_materials_ingredients'").
		Scan(&indexSQL).Error
	if err != nil {
		t.Fatalf("query sqlite_master error: %v", err)
	}
	if indexSQL == "" {
		t.Fatal("index idx_materials_ingredients not found in sqlite_master")
	}
	norm := strings.ToUpper(strings.Join(strings.Fields(strings.ReplaceAll(indexSQL, "`", "")), " "))
	if !strings.HasPrefix(norm, "CREATE UNIQUE INDEX IDX_MATERIALS_INGREDIENTS ON MATERIALS(") {
		t.Errorf("unexpected index SQL: %q", indexSQL)
	}
	if !strings.Contains(norm, "FIRST_INGREDIENT_ID") || !strings.Contains(norm, "SECOND_INGREDIENT_ID") {
		t.Errorf("index SQL missing ingredient columns: %q", indexSQL)
	}
	const wantWhere = "WHERE FIRST_INGREDIENT_ID IS NOT NULL AND SECOND_INGREDIENT_ID IS NOT NULL"
	if !strings.Contains(norm, wantWhere) {
		t.Errorf("index SQL missing partial WHERE clause %q: %q", wantWhere, indexSQL)
	}

	type indexListRow struct {
		Seq     int
		Name    string
		Unique  int
		Origin  string
		Partial int
	}
	var rows []indexListRow
	err = db.DB().Raw("PRAGMA index_list(materials)").Scan(&rows).Error
	if err != nil {
		t.Fatalf("PRAGMA index_list error: %v", err)
	}
	var found *indexListRow
	for i := range rows {
		if rows[i].Name == "idx_materials_ingredients" {
			found = &rows[i]
			break
		}
	}
	if found == nil {
		t.Fatal("idx_materials_ingredients missing from PRAGMA index_list(materials)")
	}
	if found.Unique != 1 {
		t.Errorf("idx_materials_ingredients unique = %d, want 1", found.Unique)
	}
	if found.Partial != 1 {
		t.Errorf("idx_materials_ingredients partial = %d, want 1", found.Partial)
	}

	type indexInfoRow struct {
		Seqno int
		Cid   int
		Name  string
	}
	var cols []indexInfoRow
	err = db.DB().Raw("PRAGMA index_info(idx_materials_ingredients)").Scan(&cols).Error
	if err != nil {
		t.Fatalf("PRAGMA index_info error: %v", err)
	}
	if len(cols) != 2 || cols[0].Name != "first_ingredient_id" || cols[1].Name != "second_ingredient_id" {
		t.Errorf("PRAGMA index_info(idx_materials_ingredients) = %+v, want [first_ingredient_id second_ingredient_id]", cols)
	}

	// The index must enforce uniqueness at the SQL level for recipe rows and
	// ignore raw rows whose ingredients are NULL.
	repo := sqlite.NewMaterialRepo(db)
	mustAdd(t, repo, recipeMaterial("iron", 1, 2, 40))

	err = db.DB().Exec("INSERT INTO materials (first_ingredient_id, second_ingredient_id, name, price) VALUES (?, ?, ?, ?)", 1, 2, "direct-dup", 10).Error
	if err == nil {
		t.Fatal("direct insert duplicating recipe (1,2) succeeded; partial unique index not enforced")
	}
	if !errors.Is(err, gorm.ErrDuplicatedKey) {
		t.Errorf("direct duplicate recipe insert error = %v, want translated UNIQUE constraint failure", err)
	}

	if err := db.DB().Exec("INSERT INTO materials (first_ingredient_id, second_ingredient_id, name, price) VALUES (NULL, NULL, ?, ?)", "raw-one", 1).Error; err != nil {
		t.Errorf("direct raw insert 1 error: %v", err)
	}
	if err := db.DB().Exec("INSERT INTO materials (first_ingredient_id, second_ingredient_id, name, price) VALUES (NULL, NULL, ?, ?)", "raw-two", 2).Error; err != nil {
		t.Errorf("direct raw insert 2 error: %v", err)
	}

	// Name uniqueness must remain enforced as well.
	err = db.DB().Exec("INSERT INTO materials (first_ingredient_id, second_ingredient_id, name, price) VALUES (NULL, NULL, ?, ?)", "iron", 1).Error
	if err == nil {
		t.Fatal("direct insert duplicating name iron succeeded; unique name constraint not enforced")
	}
}

func TestMaterialRepoFindByIngrIDNotFoundInsideTx(t *testing.T) {
	ctx := context.Background()
	repo, db := newRepo(t)

	err := db.WithTx(ctx, func(ctx context.Context) error {
		_, err := repo.FindByIngrID(ctx, 1, 2)
		return err
	})
	assertNotFound(t, err)
}
