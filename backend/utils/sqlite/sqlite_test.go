package sqlite_test

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	dbsqlite "chem-factory/utils/sqlite"
	"gorm.io/gorm"
)

// crudRecord is a tiny local model used to exercise the database wrapper
// without depending on any module adapter model.
type crudRecord struct {
	ID        uint   `gorm:"primaryKey;autoIncrement"`
	Name      string `gorm:"not null;unique"`
	Count     int    `gorm:"not null"`
	CreatedAt time.Time
	UpdatedAt time.Time
}

func (crudRecord) TableName() string { return "crud_records" }

// uniqueRecord has a single-column unique constraint to exercise GORM's
// duplicate-key error translation.
type uniqueRecord struct {
	ID   uint   `gorm:"primaryKey;autoIncrement"`
	Code string `gorm:"not null;unique"`
}

func (uniqueRecord) TableName() string { return "unique_records" }

// newTestDB opens a Database on a fresh temp file and registers Close cleanup.
func newTestDB(t *testing.T) *dbsqlite.Database {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("Close() error: %v", err)
		}
	})
	return db
}

func assertPragmas(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	sqlDB, err := db.DB().DB()
	if err != nil {
		t.Fatalf("DB().DB() error: %v", err)
	}

	var journalMode string
	if err := sqlDB.QueryRow("PRAGMA journal_mode").Scan(&journalMode); err != nil {
		t.Fatalf("PRAGMA journal_mode error: %v", err)
	}
	if strings.ToLower(journalMode) != "wal" {
		t.Errorf("journal_mode = %q, want %q", journalMode, "wal")
	}

	var busyTimeout int
	if err := sqlDB.QueryRow("PRAGMA busy_timeout").Scan(&busyTimeout); err != nil {
		t.Fatalf("PRAGMA busy_timeout error: %v", err)
	}
	if busyTimeout != 5000 {
		t.Errorf("busy_timeout = %d, want 5000", busyTimeout)
	}

	var foreignKeys int
	if err := sqlDB.QueryRow("PRAGMA foreign_keys").Scan(&foreignKeys); err != nil {
		t.Fatalf("PRAGMA foreign_keys error: %v", err)
	}
	if foreignKeys != 1 {
		t.Errorf("foreign_keys = %d, want 1", foreignKeys)
	}

	var synchronous int
	if err := sqlDB.QueryRow("PRAGMA synchronous").Scan(&synchronous); err != nil {
		t.Fatalf("PRAGMA synchronous error: %v", err)
	}
	if synchronous != 1 {
		t.Errorf("synchronous = %d, want 1 (NORMAL)", synchronous)
	}
}

func TestNewPragmas(t *testing.T) {
	t.Run("absolute path", func(t *testing.T) {
		db := newTestDB(t)
		assertPragmas(t, db)
	})

	t.Run("absolute path with spaces", func(t *testing.T) {
		dir := filepath.Join(t.TempDir(), "dir with spaces")
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("MkdirAll error: %v", err)
		}
		path := filepath.Join(dir, "test db.db")
		db, err := dbsqlite.New(path)
		if err != nil {
			t.Fatalf("New(%q) error: %v", path, err)
		}
		t.Cleanup(func() {
			if err := db.Close(); err != nil {
				t.Errorf("Close() error: %v", err)
			}
		})
		assertPragmas(t, db)
	})

	t.Run("relative path", func(t *testing.T) {
		t.Chdir(t.TempDir())
		if err := os.MkdirAll("nested dir", 0o755); err != nil {
			t.Fatalf("MkdirAll error: %v", err)
		}
		path := filepath.Join("nested dir", "test.db")
		db, err := dbsqlite.New(path)
		if err != nil {
			t.Fatalf("New(%q) error: %v", path, err)
		}
		t.Cleanup(func() {
			if err := db.Close(); err != nil {
				t.Errorf("Close() error: %v", err)
			}
		})
		assertPragmas(t, db)
	})
}

func TestNewInvalidPathReturnsWrappedError(t *testing.T) {
	path := filepath.Join(t.TempDir(), "missing-parent", "test.db")
	db, err := dbsqlite.New(path)
	if err == nil {
		if db != nil {
			_ = db.Close()
		}
		t.Fatalf("New(%q) error = nil, want open error", path)
	}
	if db != nil {
		t.Fatalf("New(%q) returned non-nil database alongside error", path)
	}
	wantPrefix := fmt.Sprintf("sqlite: open %q: ", path)
	if !strings.HasPrefix(err.Error(), wantPrefix) {
		t.Errorf("error = %q, want prefix %q", err.Error(), wantPrefix)
	}
}

func TestCRUD(t *testing.T) {
	db := newTestDB(t)
	if err := db.DB().AutoMigrate(&crudRecord{}); err != nil {
		t.Fatalf("AutoMigrate error: %v", err)
	}

	ctx := context.Background()

	created := crudRecord{Name: "alpha", Count: 1}
	if err := db.Extract(ctx).Create(&created).Error; err != nil {
		t.Fatalf("Create error: %v", err)
	}
	if created.ID == 0 {
		t.Fatal("Create did not assign an ID")
	}

	var got crudRecord
	if err := db.Extract(ctx).First(&got, created.ID).Error; err != nil {
		t.Fatalf("First error: %v", err)
	}
	if got.Name != "alpha" || got.Count != 1 {
		t.Errorf("First = %+v, want Name=alpha Count=1", got)
	}

	if err := db.Extract(ctx).Model(&crudRecord{}).Where("id = ?", created.ID).Update("count", 5).Error; err != nil {
		t.Fatalf("Update error: %v", err)
	}
	if err := db.Extract(ctx).First(&got, created.ID).Error; err != nil {
		t.Fatalf("First after update error: %v", err)
	}
	if got.Count != 5 {
		t.Errorf("Count after update = %d, want 5", got.Count)
	}

	var all []crudRecord
	if err := db.Extract(ctx).Find(&all).Error; err != nil {
		t.Fatalf("Find error: %v", err)
	}
	if len(all) != 1 {
		t.Fatalf("Find returned %d rows, want 1", len(all))
	}

	if err := db.Extract(ctx).Delete(&crudRecord{}, created.ID).Error; err != nil {
		t.Fatalf("Delete error: %v", err)
	}
	if err := db.Extract(ctx).First(&got, created.ID).Error; !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Errorf("First after delete error = %v, want gorm.ErrRecordNotFound", err)
	}
}

func TestWithTxCommit(t *testing.T) {
	db := newTestDB(t)
	if err := db.DB().AutoMigrate(&crudRecord{}); err != nil {
		t.Fatalf("AutoMigrate error: %v", err)
	}

	ctx := context.Background()
	if dbsqlite.IsTx(ctx) {
		t.Fatal("IsTx(background ctx) = true, want false")
	}

	var id uint
	err := db.WithTx(ctx, func(txCtx context.Context) error {
		if !dbsqlite.IsTx(txCtx) {
			return errors.New("IsTx(txCtx) = false, want true")
		}
		if dbsqlite.IsTx(ctx) {
			return errors.New("IsTx(parent ctx) = true inside tx, want false")
		}
		if db.Extract(txCtx) != db.Extract(txCtx) {
			return errors.New("Extract(txCtx) did not return the same transaction handle")
		}

		rec := crudRecord{Name: "committed", Count: 7}
		if err := db.Extract(txCtx).Create(&rec).Error; err != nil {
			return err
		}
		id = rec.ID

		// Uncommitted row must be visible through the transaction context.
		var count int64
		if err := db.Extract(txCtx).Model(&crudRecord{}).Where("name = ?", "committed").Count(&count).Error; err != nil {
			return err
		}
		if count != 1 {
			return fmt.Errorf("tx-visible count = %d, want 1", count)
		}
		return nil
	})
	if err != nil {
		t.Fatalf("WithTx commit error: %v", err)
	}
	if id == 0 {
		t.Fatal("callback did not run")
	}

	var got crudRecord
	if err := db.Extract(ctx).First(&got, id).Error; err != nil {
		t.Fatalf("committed row not visible after commit: %v", err)
	}
	if got.Name != "committed" || got.Count != 7 {
		t.Errorf("committed row = %+v, want Name=committed Count=7", got)
	}
}

func TestWithTxRollback(t *testing.T) {
	db := newTestDB(t)
	if err := db.DB().AutoMigrate(&crudRecord{}); err != nil {
		t.Fatalf("AutoMigrate error: %v", err)
	}

	ctx := context.Background()
	if err := db.Extract(ctx).Create(&crudRecord{Name: "keeper", Count: 1}).Error; err != nil {
		t.Fatalf("seed Create error: %v", err)
	}

	errBoom := errors.New("boom")
	err := db.WithTx(ctx, func(txCtx context.Context) error {
		if !dbsqlite.IsTx(txCtx) {
			return errors.New("IsTx(txCtx) = false, want true")
		}
		if err := db.Extract(txCtx).Create(&crudRecord{Name: "rolled-back", Count: 2}).Error; err != nil {
			return err
		}
		return errBoom
	})
	if err != errBoom {
		t.Fatalf("WithTx error = %v, want unchanged callback error %v", err, errBoom)
	}

	var rolledBack int64
	if err := db.Extract(ctx).Model(&crudRecord{}).Where("name = ?", "rolled-back").Count(&rolledBack).Error; err != nil {
		t.Fatalf("Count after rollback error: %v", err)
	}
	if rolledBack != 0 {
		t.Errorf("rows after rollback = %d, want 0", rolledBack)
	}

	var keeper int64
	if err := db.Extract(ctx).Model(&crudRecord{}).Where("name = ?", "keeper").Count(&keeper).Error; err != nil {
		t.Fatalf("Count keeper error: %v", err)
	}
	if keeper != 1 {
		t.Errorf("pre-existing rows after rollback = %d, want 1", keeper)
	}
}

func TestWithTxCanceledContext(t *testing.T) {
	db := newTestDB(t)
	if err := db.DB().AutoMigrate(&crudRecord{}); err != nil {
		t.Fatalf("AutoMigrate error: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	called := false
	err := db.WithTx(ctx, func(txCtx context.Context) error {
		called = true
		return nil
	})
	if err == nil {
		t.Fatal("WithTx with canceled ctx error = nil, want context.Canceled")
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("WithTx with canceled ctx error = %v, want errors.Is(err, context.Canceled)", err)
	}
	if called {
		t.Error("WithTx ran callback despite canceled ctx")
	}
}

func TestExtractCanceledContext(t *testing.T) {
	db := newTestDB(t)
	if err := db.DB().AutoMigrate(&crudRecord{}); err != nil {
		t.Fatalf("AutoMigrate error: %v", err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	var got []crudRecord
	err := db.Extract(ctx).Find(&got).Error
	if err == nil {
		t.Fatal("Extract(canceled).Find error = nil, want context.Canceled")
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("Extract(canceled).Find error = %v, want errors.Is(err, context.Canceled)", err)
	}
}

func TestTranslateErrorDuplicateUnique(t *testing.T) {
	db := newTestDB(t)
	if err := db.DB().AutoMigrate(&uniqueRecord{}); err != nil {
		t.Fatalf("AutoMigrate error: %v", err)
	}

	ctx := context.Background()
	if err := db.Extract(ctx).Create(&uniqueRecord{Code: "dup"}).Error; err != nil {
		t.Fatalf("first Create error: %v", err)
	}
	err := db.Extract(ctx).Create(&uniqueRecord{Code: "dup"}).Error
	if err == nil {
		t.Fatal("second Create error = nil, want duplicate error")
	}
	if !errors.Is(err, gorm.ErrDuplicatedKey) {
		t.Errorf("duplicate Create error = %v, want errors.Is(err, gorm.ErrDuplicatedKey)", err)
	}

	err = db.WithTx(ctx, func(txCtx context.Context) error {
		return db.Extract(txCtx).Create(&uniqueRecord{Code: "dup"}).Error
	})
	if !errors.Is(err, gorm.ErrDuplicatedKey) {
		t.Errorf("duplicate Create in tx error = %v, want errors.Is(err, gorm.ErrDuplicatedKey)", err)
	}
}

func TestClose(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("New(%q) error: %v", path, err)
	}
	sqlDB, err := db.DB().DB()
	if err != nil {
		t.Fatalf("DB().DB() error: %v", err)
	}

	if err := db.Close(); err != nil {
		t.Fatalf("Close() error: %v", err)
	}
	if err := sqlDB.Ping(); err == nil {
		t.Error("Ping() after Close error = nil, want closed-database error")
	}
	if err := db.DB().Exec("SELECT 1").Error; err == nil {
		t.Error("Exec after Close error = nil, want closed-database error")
	}
}
