package sqlite_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"chem-factory/internal/modules/material/adapter/sqlite"
	dbsqlite "chem-factory/utils/sqlite"
	"gorm.io/gorm"
)

func newFavoriteRepo(t *testing.T) (*sqlite.FavoriteRepo, *dbsqlite.Database) {
	t.Helper()
	db := newTestDB(t)
	return sqlite.NewFavoriteRepo(db), db
}

func favoritePairCount(t *testing.T, db *dbsqlite.Database) int64 {
	t.Helper()
	var count int64
	if err := db.DB().Raw("SELECT COUNT(*) FROM material_favorites").Scan(&count).Error; err != nil {
		t.Fatalf("count material_favorites error: %v", err)
	}
	return count
}

func TestFavoriteRepoAddIdempotent(t *testing.T) {
	ctx := context.Background()
	repo, db := newFavoriteRepo(t)

	first := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	if err := repo.Add(ctx, 1, 7, first); err != nil {
		t.Fatalf("first Add() error: %v", err)
	}
	if got := favoritePairCount(t, db); got != 1 {
		t.Fatalf("rows after first Add = %d, want 1", got)
	}

	var stored sqlite.MaterialFavorite
	if err := db.Extract(ctx).Where("user_id = ? AND material_id = ?", 1, 7).First(&stored).Error; err != nil {
		t.Fatalf("select stored favorite error: %v", err)
	}
	if stored.UserID != 1 || stored.MaterialID != 7 || stored.ID == 0 {
		t.Errorf("stored favorite = %+v, want user 1 material 7 with non-zero id", stored)
	}
	if !stored.CreatedAt.Equal(first) {
		t.Errorf("stored CreatedAt = %v, want %v", stored.CreatedAt, first)
	}

	// Second PUT with a later timestamp is a no-op success: one row, original
	// CreatedAt preserved.
	second := first.Add(2 * time.Hour)
	if err := repo.Add(ctx, 1, 7, second); err != nil {
		t.Fatalf("second Add() error: %v", err)
	}
	if got := favoritePairCount(t, db); got != 1 {
		t.Fatalf("rows after duplicate Add = %d, want 1", got)
	}
	if err := db.Extract(ctx).Where("user_id = ? AND material_id = ?", 1, 7).First(&stored).Error; err != nil {
		t.Fatalf("select stored favorite error: %v", err)
	}
	if !stored.CreatedAt.Equal(first) {
		t.Errorf("CreatedAt after duplicate Add = %v, want original %v", stored.CreatedAt, first)
	}

	// Same material favorited by another user and another material by user 1
	// are distinct pairs.
	if err := repo.Add(ctx, 2, 7, second); err != nil {
		t.Fatalf("Add(2,7) error: %v", err)
	}
	if err := repo.Add(ctx, 1, 8, second); err != nil {
		t.Fatalf("Add(1,8) error: %v", err)
	}
	if got := favoritePairCount(t, db); got != 3 {
		t.Fatalf("rows after distinct pairs = %d, want 3", got)
	}
}

func TestFavoriteRepoAddZeroTimeUsesTimestamp(t *testing.T) {
	ctx := context.Background()
	repo, db := newFavoriteRepo(t)

	if err := repo.Add(ctx, 1, 7, time.Time{}); err != nil {
		t.Fatalf("Add() with zero time error: %v", err)
	}
	var stored sqlite.MaterialFavorite
	if err := db.Extract(ctx).Where("user_id = ? AND material_id = ?", 1, 7).First(&stored).Error; err != nil {
		t.Fatalf("select stored favorite error: %v", err)
	}
	if stored.CreatedAt.IsZero() {
		t.Error("stored CreatedAt is zero; want DB CURRENT_TIMESTAMP default")
	}
}

func TestFavoriteRepoAddValidatesIDs(t *testing.T) {
	ctx := context.Background()
	repo, db := newFavoriteRepo(t)
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	cases := []struct {
		name       string
		userID     uint
		materialID uint
	}{
		{"zero user", 0, 7},
		{"zero material", 1, 0},
		{"both zero", 0, 0},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := repo.Add(ctx, tc.userID, tc.materialID, now)
			assertInternal(t, err)
		})
	}
	if got := favoritePairCount(t, db); got != 0 {
		t.Errorf("rows after rejected Add calls = %d, want 0", got)
	}
}

func TestFavoriteRepoRemoveIdempotent(t *testing.T) {
	ctx := context.Background()
	repo, db := newFavoriteRepo(t)
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	if err := repo.Add(ctx, 1, 7, now); err != nil {
		t.Fatalf("Add(1,7) error: %v", err)
	}
	if err := repo.Add(ctx, 2, 7, now); err != nil {
		t.Fatalf("Add(2,7) error: %v", err)
	}

	// Removing user 1's favorite must not touch user 2's row for the same
	// material.
	if err := repo.Remove(ctx, 1, 7); err != nil {
		t.Fatalf("Remove(1,7) error: %v", err)
	}
	if got := favoritePairCount(t, db); got != 1 {
		t.Fatalf("rows after Remove(1,7) = %d, want 1", got)
	}
	ok, err := repo.IsFavorite(ctx, 1, 7)
	if err != nil {
		t.Fatalf("IsFavorite(1,7) error: %v", err)
	}
	if ok {
		t.Error("IsFavorite(1,7) = true after Remove, want false")
	}
	ok, err = repo.IsFavorite(ctx, 2, 7)
	if err != nil {
		t.Fatalf("IsFavorite(2,7) error: %v", err)
	}
	if !ok {
		t.Error("IsFavorite(2,7) = false after removing user 1's favorite, want true")
	}

	// Repeating the delete and deleting a pair that never existed are both
	// no-op successes.
	if err := repo.Remove(ctx, 1, 7); err != nil {
		t.Fatalf("second Remove(1,7) error: %v", err)
	}
	if err := repo.Remove(ctx, 9, 99); err != nil {
		t.Fatalf("Remove(9,99) error: %v", err)
	}
	if got := favoritePairCount(t, db); got != 1 {
		t.Errorf("rows after no-op removes = %d, want 1", got)
	}
}

func TestFavoriteRepoIsFavorite(t *testing.T) {
	ctx := context.Background()
	repo, _ := newFavoriteRepo(t)
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	if err := repo.Add(ctx, 1, 7, now); err != nil {
		t.Fatalf("Add(1,7) error: %v", err)
	}

	cases := []struct {
		name       string
		userID     uint
		materialID uint
		want       bool
	}{
		{"favorited pair", 1, 7, true},
		{"other user same material", 2, 7, false},
		{"same user other material", 1, 8, false},
		{"unknown pair", 99, 99, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := repo.IsFavorite(ctx, tc.userID, tc.materialID)
			if err != nil {
				t.Fatalf("IsFavorite(%d,%d) error: %v", tc.userID, tc.materialID, err)
			}
			if got != tc.want {
				t.Errorf("IsFavorite(%d,%d) = %v, want %v", tc.userID, tc.materialID, got, tc.want)
			}
		})
	}
}

func TestFavoriteRepoFindFavoriteIDs(t *testing.T) {
	ctx := context.Background()
	repo, _ := newFavoriteRepo(t)
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	t.Run("empty result is a non-nil empty map", func(t *testing.T) {
		got, err := repo.FindFavoriteIDs(ctx, 1)
		if err != nil {
			t.Fatalf("FindFavoriteIDs(1) error: %v", err)
		}
		if got == nil {
			t.Fatal("FindFavoriteIDs(1) = nil, want non-nil empty map")
		}
		if len(got) != 0 {
			t.Errorf("FindFavoriteIDs(1) = %v, want empty map", got)
		}
	})

	// user 1: materials 1, 2; user 2: materials 2, 3; user 3: none.
	for _, pair := range [][2]uint{{1, 1}, {1, 2}, {2, 2}, {2, 3}} {
		if err := repo.Add(ctx, pair[0], pair[1], now); err != nil {
			t.Fatalf("Add(%d,%d) error: %v", pair[0], pair[1], err)
		}
	}

	t.Run("user 1 sees only their favorites", func(t *testing.T) {
		got, err := repo.FindFavoriteIDs(ctx, 1)
		if err != nil {
			t.Fatalf("FindFavoriteIDs(1) error: %v", err)
		}
		if len(got) != 2 || !got[1] || !got[2] || got[3] {
			t.Errorf("FindFavoriteIDs(1) = %v, want {1:true, 2:true}", got)
		}
	})

	t.Run("user 2 sees only their favorites", func(t *testing.T) {
		got, err := repo.FindFavoriteIDs(ctx, 2)
		if err != nil {
			t.Fatalf("FindFavoriteIDs(2) error: %v", err)
		}
		if len(got) != 2 || got[1] || !got[2] || !got[3] {
			t.Errorf("FindFavoriteIDs(2) = %v, want {2:true, 3:true}", got)
		}
	})

	t.Run("user with no favorites gets non-nil empty map", func(t *testing.T) {
		got, err := repo.FindFavoriteIDs(ctx, 3)
		if err != nil {
			t.Fatalf("FindFavoriteIDs(3) error: %v", err)
		}
		if got == nil {
			t.Fatal("FindFavoriteIDs(3) = nil, want non-nil empty map")
		}
		if len(got) != 0 {
			t.Errorf("FindFavoriteIDs(3) = %v, want empty map", got)
		}
	})
}

func TestFavoriteRepoInsideTx(t *testing.T) {
	ctx := context.Background()
	repo, db := newFavoriteRepo(t)
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	t.Run("committed tx persists favorite", func(t *testing.T) {
		err := db.WithTx(ctx, func(ctx context.Context) error {
			if err := repo.Add(ctx, 1, 7, now); err != nil {
				return err
			}
			ok, err := repo.IsFavorite(ctx, 1, 7)
			if err != nil {
				return err
			}
			if !ok {
				t.Error("IsFavorite inside tx = false after Add, want true")
			}
			ids, err := repo.FindFavoriteIDs(ctx, 1)
			if err != nil {
				return err
			}
			if !ids[7] {
				t.Errorf("FindFavoriteIDs inside tx = %v, want 7 present", ids)
			}
			return nil
		})
		if err != nil {
			t.Fatalf("WithTx() error: %v", err)
		}
		if got := favoritePairCount(t, db); got != 1 {
			t.Fatalf("rows after committed tx = %d, want 1", got)
		}
	})

	t.Run("rollback discards favorite", func(t *testing.T) {
		sentinel := errors.New("rollback")
		err := db.WithTx(ctx, func(ctx context.Context) error {
			if err := repo.Add(ctx, 2, 8, now); err != nil {
				return err
			}
			return sentinel
		})
		if !errors.Is(err, sentinel) {
			t.Fatalf("WithTx() error = %v, want sentinel", err)
		}
		ok, err := repo.IsFavorite(ctx, 2, 8)
		if err != nil {
			t.Fatalf("IsFavorite(2,8) error: %v", err)
		}
		if ok {
			t.Error("IsFavorite(2,8) = true after rollback, want false")
		}
	})
}

func TestFavoriteAutoMigrateSchema(t *testing.T) {
	db := newTestDB(t)

	t.Run("table name", func(t *testing.T) {
		var count int64
		err := db.DB().Raw("SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'material_favorites'").Scan(&count).Error
		if err != nil {
			t.Fatalf("query sqlite_master error: %v", err)
		}
		if count != 1 {
			t.Fatalf("table material_favorites count = %d, want 1", count)
		}
	})

	t.Run("unique pair index SQL and flags", func(t *testing.T) {
		var indexSQL string
		err := db.DB().
			Raw("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'material_favorites' AND name = 'idx_favorites_user_material'").
			Scan(&indexSQL).Error
		if err != nil {
			t.Fatalf("query sqlite_master error: %v", err)
		}
		if indexSQL == "" {
			t.Fatal("index idx_favorites_user_material not found in sqlite_master")
		}
		norm := strings.ToUpper(strings.Join(strings.Fields(strings.ReplaceAll(indexSQL, "`", "")), " "))
		if !strings.HasPrefix(norm, "CREATE UNIQUE INDEX IDX_FAVORITES_USER_MATERIAL ON MATERIAL_FAVORITES(") {
			t.Errorf("unexpected index SQL: %q", indexSQL)
		}
		if !strings.Contains(norm, "USER_ID") || !strings.Contains(norm, "MATERIAL_ID") {
			t.Errorf("index SQL missing columns: %q", indexSQL)
		}

		type indexListRow struct {
			Seq     int
			Name    string
			Unique  int
			Origin  string
			Partial int
		}
		var rows []indexListRow
		if err := db.DB().Raw("PRAGMA index_list(material_favorites)").Scan(&rows).Error; err != nil {
			t.Fatalf("PRAGMA index_list error: %v", err)
		}
		var uniqueIdx *indexListRow
		plainIndexes := make(map[string]bool)
		for i := range rows {
			if rows[i].Name == "idx_favorites_user_material" {
				uniqueIdx = &rows[i]
				continue
			}
			plainIndexes[rows[i].Name] = true
		}
		if uniqueIdx == nil {
			t.Fatal("idx_favorites_user_material missing from PRAGMA index_list(material_favorites)")
		}
		if uniqueIdx.Unique != 1 {
			t.Errorf("idx_favorites_user_material unique = %d, want 1", uniqueIdx.Unique)
		}
		if uniqueIdx.Partial != 0 {
			t.Errorf("idx_favorites_user_material partial = %d, want 0", uniqueIdx.Partial)
		}

		type indexInfoRow struct {
			Seqno int
			Cid   int
			Name  string
		}
		var cols []indexInfoRow
		if err := db.DB().Raw("PRAGMA index_info(idx_favorites_user_material)").Scan(&cols).Error; err != nil {
			t.Fatalf("PRAGMA index_info error: %v", err)
		}
		if len(cols) != 2 || cols[0].Name != "user_id" || cols[1].Name != "material_id" {
			t.Errorf("PRAGMA index_info(idx_favorites_user_material) = %+v, want [user_id material_id]", cols)
		}

		// Non-unique lookup indexes on each column must exist as well.
		covered := make(map[string]bool)
		for name := range plainIndexes {
			var info []indexInfoRow
			if err := db.DB().Raw("PRAGMA index_info(" + name + ")").Scan(&info).Error; err != nil {
				t.Fatalf("PRAGMA index_info(%s) error: %v", name, err)
			}
			if len(info) == 1 {
				covered[info[0].Name] = true
			}
		}
		if !covered["user_id"] {
			t.Errorf("no single-column index on material_favorites.user_id; indexes = %v", plainIndexes)
		}
		if !covered["material_id"] {
			t.Errorf("no single-column index on material_favorites.material_id; indexes = %v", plainIndexes)
		}
	})

	t.Run("duplicate direct insert is rejected by unique index", func(t *testing.T) {
		err := db.DB().Exec("INSERT INTO material_favorites (user_id, material_id) VALUES (?, ?)", 1, 2).Error
		if err != nil {
			t.Fatalf("first direct insert error: %v", err)
		}
		err = db.DB().Exec("INSERT INTO material_favorites (user_id, material_id) VALUES (?, ?)", 1, 2).Error
		if err == nil {
			t.Fatal("duplicate direct insert succeeded; unique index not enforced")
		}
		if !errors.Is(err, gorm.ErrDuplicatedKey) {
			t.Errorf("duplicate direct insert error = %v, want translated UNIQUE constraint failure", err)
		}
	})
}
