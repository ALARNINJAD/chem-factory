package sqlite_test

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	mixersqlite "chem-factory/internal/modules/mixer/adapter/sqlite"
	mixdomain "chem-factory/internal/modules/mixer/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"

	"gorm.io/gorm"
)

// newTestRepo creates an isolated database with only the mixes table in
// t.TempDir so tests never touch the repository's sqlite.db or use :memory:.
func newTestRepo(t *testing.T) (*mixersqlite.MixerRepo, *dbsqlite.Database) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("sqlite.New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close() error: %v", err)
		}
	})
	if err := db.DB().AutoMigrate(&mixersqlite.Mix{}); err != nil {
		t.Fatalf("AutoMigrate(Mix) error: %v", err)
	}
	return mixersqlite.NewMixerRepo(db), db
}

func requireAppErr(t *testing.T, err error, wantKind apperr.Kind, wantName, wantMessage string) *apperr.Error {
	t.Helper()
	if err == nil {
		t.Fatalf("expected app error (kind=%s name=%q message=%q), got nil", wantKind, wantName, wantMessage)
	}
	var ae *apperr.Error
	if !errors.As(err, &ae) || ae == nil {
		t.Fatalf("error %v has type %T, want *apperr.Error", err, err)
	}
	if ae.Kind != wantKind {
		t.Errorf("Kind = %s (%d), want %s (%d)", ae.Kind, ae.Kind, wantKind, wantKind)
	}
	if ae.Name != wantName {
		t.Errorf("Name = %q, want %q", ae.Name, wantName)
	}
	if ae.Message != wantMessage {
		t.Errorf("Message = %q, want %q", ae.Message, wantMessage)
	}
	return ae
}

func requireMixNotFound(t *testing.T, err error) *apperr.Error {
	t.Helper()
	return requireAppErr(t, err, apperr.KindNotFound, lang.ErrorMixNotFound, lang.MessageMixNotFound)
}

func uptr(v uint) *uint { return &v }

// seedMix inserts a fixture row through GORM and returns it with its
// generated ID and DateTime populated.
func seedMix(t *testing.T, db *dbsqlite.Database, m mixersqlite.Mix) mixersqlite.Mix {
	t.Helper()
	if m.DateTime.IsZero() {
		m.DateTime = time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC)
	}
	if err := db.DB().Create(&m).Error; err != nil {
		t.Fatalf("seed mix via GORM error: %v", err)
	}
	return m
}

func domainFromSeed(t *testing.T, m mixersqlite.Mix) mixdomain.Mix {
	t.Helper()
	d := mixdomain.Mix{
		ID:              m.ID,
		UserID:          m.UserID,
		Amount:          m.Amount,
		DateTime:        m.DateTime,
		DurationSeconds: m.DurationSeconds,
	}
	if m.FirstIngredientID != nil {
		d.FirstIngredientID = *m.FirstIngredientID
	}
	if m.SecondIngredientID != nil {
		d.SecondIngredientID = *m.SecondIngredientID
	}
	if m.MixerID != nil {
		d.MixerID = *m.MixerID
	}
	return d
}

func assertMixEqual(t *testing.T, got, want mixdomain.Mix) {
	t.Helper()
	if got.ID != want.ID {
		t.Errorf("ID = %d, want %d", got.ID, want.ID)
	}
	if got.UserID != want.UserID {
		t.Errorf("UserID = %d, want %d", got.UserID, want.UserID)
	}
	if got.FirstIngredientID != want.FirstIngredientID {
		t.Errorf("FirstIngredientID = %d, want %d", got.FirstIngredientID, want.FirstIngredientID)
	}
	if got.SecondIngredientID != want.SecondIngredientID {
		t.Errorf("SecondIngredientID = %d, want %d", got.SecondIngredientID, want.SecondIngredientID)
	}
	if got.Amount != want.Amount {
		t.Errorf("Amount = %d, want %d", got.Amount, want.Amount)
	}
	if !got.DateTime.Equal(want.DateTime) {
		t.Errorf("DateTime = %v, want %v", got.DateTime, want.DateTime)
	}
	if got.MixerID != want.MixerID {
		t.Errorf("MixerID = %d, want %d", got.MixerID, want.MixerID)
	}
	if got.DurationSeconds != want.DurationSeconds {
		t.Errorf("DurationSeconds = %d, want %d", got.DurationSeconds, want.DurationSeconds)
	}
}

func TestAddAndFindByID(t *testing.T) {
	repo, _ := newTestRepo(t)
	ctx := context.Background()

	dt := time.Date(2026, 12, 25, 10, 20, 30, 123456000, time.UTC)
	want := mixdomain.Mix{
		UserID:             7,
		FirstIngredientID:  2,
		SecondIngredientID: 5,
		Amount:             3,
		DateTime:           dt,
	}
	if err := repo.Add(ctx, &want); err != nil {
		t.Fatalf("Add() error: %v", err)
	}
	if want.ID == 0 {
		t.Fatalf("Add() did not assign a positive ID to the passed mix")
	}

	list, err := repo.GetByUserID(ctx, 7)
	if err != nil {
		t.Fatalf("GetByUserID() error: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("GetByUserID() returned %d mixes, want 1", len(list))
	}
	if list[0].ID != want.ID {
		t.Fatalf("GetByUserID() id = %d, want inserted id %d", list[0].ID, want.ID)
	}

	got, err := repo.FindByID(ctx, want.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) error: %v", want.ID, err)
	}
	assertMixEqual(t, got, want)
}

func TestAddNullableIngredientsPersistAsNull(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	dt := time.Date(2026, 12, 25, 11, 0, 0, 0, time.UTC)
	want := mixdomain.Mix{
		UserID:             1,
		FirstIngredientID:  0,
		SecondIngredientID: 0,
		Amount:             10,
		DateTime:           dt,
	}
	if err := repo.Add(ctx, &want); err != nil {
		t.Fatalf("Add() error: %v", err)
	}

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID() error: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("GetByUserID() returned %d mixes, want 1", len(list))
	}
	got := list[0]
	assertMixEqual(t, got, want)

	var raw mixersqlite.Mix
	if err := db.Extract(ctx).First(&raw, got.ID).Error; err != nil {
		t.Fatalf("read raw mix error: %v", err)
	}
	if raw.FirstIngredientID != nil || raw.SecondIngredientID != nil {
		t.Fatalf("nullable ingredient pointers not preserved: first=%v second=%v", raw.FirstIngredientID, raw.SecondIngredientID)
	}
	if raw.MixerID != nil {
		t.Fatalf("MixerID = %v, want NULL for legacy mix", *raw.MixerID)
	}
	if raw.DurationSeconds != 0 {
		t.Fatalf("DurationSeconds = %d, want 0", raw.DurationSeconds)
	}
}

func TestConstraintsUnchanged(t *testing.T) {
	repo, _ := newTestRepo(t)
	ctx := context.Background()
	dt := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)

	cases := []struct {
		name string
		mix  mixdomain.Mix
	}{
		{
			name: "amount zero",
			mix:  mixdomain.Mix{UserID: 1, FirstIngredientID: 1, SecondIngredientID: 2, Amount: 0, DateTime: dt},
		},
		{
			name: "amount eleven",
			mix:  mixdomain.Mix{UserID: 1, FirstIngredientID: 1, SecondIngredientID: 2, Amount: 11, DateTime: dt},
		},
		{
			name: "first greater than second",
			mix:  mixdomain.Mix{UserID: 1, FirstIngredientID: 5, SecondIngredientID: 2, Amount: 1, DateTime: dt},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			err := repo.Add(ctx, &tc.mix)
			requireAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
		})
	}

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID() error: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("invalid inserts stored %d rows, want 0", len(list))
	}
}

func TestFindByIDNotFound(t *testing.T) {
	repo, _ := newTestRepo(t)
	ctx := context.Background()

	got, err := repo.FindByID(ctx, 999)
	requireMixNotFound(t, err)
	if got != (mixdomain.Mix{}) {
		t.Errorf("FindByID() returned %+v alongside NotFound, want zero mix", got)
	}
}

func TestGetByUserID(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	mixA := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             1,
		DateTime:           time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC),
	})
	mixB := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(3),
		SecondIngredientID: uptr(3),
		Amount:             10,
		DateTime:           time.Date(2026, 12, 25, 9, 5, 0, 0, time.UTC),
	})
	other := seedMix(t, db, mixersqlite.Mix{
		UserID:             2,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             5,
		DateTime:           time.Date(2026, 12, 25, 9, 10, 0, 0, time.UTC),
	})

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID(1) error: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("GetByUserID(1) returned %d mixes, want 2", len(list))
	}
	wantByID := map[uint]mixdomain.Mix{
		mixA.ID: domainFromSeed(t, mixA),
		mixB.ID: domainFromSeed(t, mixB),
	}
	for _, got := range list {
		if got.UserID != 1 {
			t.Errorf("GetByUserID(1) returned mix for user %d (id %d)", got.UserID, got.ID)
		}
		want, ok := wantByID[got.ID]
		if !ok {
			t.Errorf("GetByUserID(1) returned unexpected mix id %d", got.ID)
			continue
		}
		assertMixEqual(t, got, want)
		delete(wantByID, got.ID)
	}
	if len(wantByID) != 0 {
		t.Errorf("GetByUserID(1) missing mixes: %v", wantByID)
	}
	if other.ID == 0 {
		t.Fatalf("seed mix for user 2 did not get an ID")
	}

	for _, userID := range []uint{3, 0} {
		empty, err := repo.GetByUserID(ctx, userID)
		if err != nil {
			t.Fatalf("GetByUserID(%d) error: %v", userID, err)
		}
		if empty == nil {
			t.Errorf("GetByUserID(%d) returned nil slice, want empty non-nil slice", userID)
		}
		if len(empty) != 0 {
			t.Errorf("GetByUserID(%d) returned %d mixes, want 0", userID, len(empty))
		}
	}
}

func TestFindByUserIDIngrID(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	target := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(2),
		SecondIngredientID: uptr(4),
		Amount:             6,
		DateTime:           time.Date(2026, 12, 25, 8, 30, 0, 0, time.UTC),
	})
	seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             2,
		DateTime:           time.Date(2026, 12, 25, 8, 35, 0, 0, time.UTC),
	})

	got, err := repo.FindByUserIDIngrID(ctx, 1, 2, 4)
	if err != nil {
		t.Fatalf("FindByUserIDIngrID(1, 2, 4) error: %v", err)
	}
	assertMixEqual(t, got, domainFromSeed(t, target))

	notFound := []struct {
		name                  string
		userID, first, second uint
	}{
		{name: "reversed ingredients", userID: 1, first: 4, second: 2},
		{name: "wrong user", userID: 2, first: 2, second: 4},
		{name: "unknown recipe", userID: 1, first: 3, second: 5},
		{name: "partial ingredient match", userID: 1, first: 2, second: 2},
	}
	for _, tc := range notFound {
		t.Run(tc.name, func(t *testing.T) {
			got, err := repo.FindByUserIDIngrID(ctx, tc.userID, tc.first, tc.second)
			requireMixNotFound(t, err)
			if got != (mixdomain.Mix{}) {
				t.Errorf("FindByUserIDIngrID() returned %+v alongside NotFound, want zero mix", got)
			}
		})
	}
}

func TestDeleteByIDOwnedDeletesOwnRow(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	mixA := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             2,
	})
	mixB := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(3),
		SecondIngredientID: uptr(4),
		Amount:             4,
	})
	other := seedMix(t, db, mixersqlite.Mix{
		UserID:             2,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             1,
	})

	if err := repo.DeleteByIDOwned(ctx, mixA.ID, 1); err != nil {
		t.Fatalf("DeleteByIDOwned(%d, 1) error: %v", mixA.ID, err)
	}

	_, err := repo.FindByID(ctx, mixA.ID)
	requireMixNotFound(t, err)

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID(1) error: %v", err)
	}
	if len(list) != 1 || list[0].ID != mixB.ID {
		t.Fatalf("GetByUserID(1) after delete = %+v, want only mix %d", list, mixB.ID)
	}

	gotB, err := repo.FindByID(ctx, mixB.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) error: %v", mixB.ID, err)
	}
	assertMixEqual(t, gotB, domainFromSeed(t, mixB))

	gotOther, err := repo.FindByID(ctx, other.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) error: %v", other.ID, err)
	}
	assertMixEqual(t, gotOther, domainFromSeed(t, other))

	// Deleting the same row again reports NotFound.
	err = repo.DeleteByIDOwned(ctx, mixA.ID, 1)
	requireMixNotFound(t, err)
}

func TestDeleteByIDOwnedWrongOwnerLeavesRowIntact(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	mix := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             3,
		DateTime:           time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC),
	})

	// A mix owned by another user and a nonexistent mix must be
	// indistinguishable to the caller.
	for _, tc := range []struct {
		name   string
		id     uint
		userID uint
	}{
		{name: "other user", id: mix.ID, userID: 2},
		{name: "zero user", id: mix.ID, userID: 0},
		{name: "nonexistent mix", id: 999, userID: 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := repo.DeleteByIDOwned(ctx, tc.id, tc.userID)
			ae := requireMixNotFound(t, err)
			if ae.Cause != nil {
				t.Errorf("Cause = %v, want nil so no existence detail leaks", ae.Cause)
			}
		})
	}

	got, err := repo.FindByID(ctx, mix.ID)
	if err != nil {
		t.Fatalf("mix row was deleted by a non-owner: FindByID(%d) error: %v", mix.ID, err)
	}
	assertMixEqual(t, got, domainFromSeed(t, mix))

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID(1) error: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("GetByUserID(1) returned %d mixes after failed deletes, want 1", len(list))
	}
}

func TestDeleteByIDOwnedNonexistent(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	// Empty table.
	err := repo.DeleteByIDOwned(ctx, 42, 1)
	requireMixNotFound(t, err)

	// Non-empty table where only another user's row exists.
	other := seedMix(t, db, mixersqlite.Mix{
		UserID:             5,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             1,
	})
	requireMixNotFound(t, repo.DeleteByIDOwned(ctx, 42, 1))

	got, err := repo.FindByID(ctx, other.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) error: %v", other.ID, err)
	}
	assertMixEqual(t, got, domainFromSeed(t, other))
}

func TestDeleteByIDOwnedIsTxAware(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	mix := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             2,
		DateTime:           time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC),
	})

	rollbackErr := errors.New("force rollback")
	err := db.WithTx(ctx, func(txCtx context.Context) error {
		if err := repo.DeleteByIDOwned(txCtx, mix.ID, 1); err != nil {
			return err
		}
		if _, findErr := repo.FindByID(txCtx, mix.ID); !apperr.Is(findErr, apperr.KindNotFound) {
			t.Errorf("FindByID inside tx after delete error = %v, want NotFound", findErr)
		}
		return rollbackErr
	})
	if !errors.Is(err, rollbackErr) {
		t.Fatalf("WithTx() error = %v, want %v", err, rollbackErr)
	}

	got, err := repo.FindByID(ctx, mix.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) after rollback error: %v", mix.ID, err)
	}
	assertMixEqual(t, got, domainFromSeed(t, mix))

	if err := db.WithTx(ctx, func(txCtx context.Context) error {
		return repo.DeleteByIDOwned(txCtx, mix.ID, 1)
	}); err != nil {
		t.Fatalf("WithTx() commit error: %v", err)
	}
	_, err = repo.FindByID(ctx, mix.ID)
	requireMixNotFound(t, err)
}

func TestAddSetsIDAndRoundTripsNewFields(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	dt := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	want := mixdomain.Mix{
		UserID:             4,
		FirstIngredientID:  1,
		SecondIngredientID: 6,
		Amount:             2,
		DateTime:           dt,
		MixerID:            3,
		DurationSeconds:    24,
	}
	if err := repo.Add(ctx, &want); err != nil {
		t.Fatalf("Add() error: %v", err)
	}
	if want.ID == 0 {
		t.Fatalf("Add() did not assign a positive ID to the passed mix")
	}

	got, err := repo.FindByID(ctx, want.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) error: %v", want.ID, err)
	}
	assertMixEqual(t, got, want)

	var raw mixersqlite.Mix
	if err := db.Extract(ctx).First(&raw, want.ID).Error; err != nil {
		t.Fatalf("read raw mix error: %v", err)
	}
	if raw.MixerID == nil || *raw.MixerID != 3 {
		t.Fatalf("raw MixerID = %v, want pointer to 3", raw.MixerID)
	}
	if raw.DurationSeconds != 24 {
		t.Fatalf("raw DurationSeconds = %d, want 24", raw.DurationSeconds)
	}
}

func TestLegacyMixRoundTrip(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	dt := time.Date(2026, 12, 25, 8, 15, 0, 0, time.UTC)
	// Raw insert omitting mixer_id and duration_seconds mirrors pre-change rows:
	// the columns must default to NULL and 0.
	if err := db.DB().Exec(
		"INSERT INTO mixes (user_id, first_ingredient_id, second_ingredient_id, amount, date_time) VALUES (?, ?, ?, ?, ?)",
		2, 1, 6, 1, dt,
	).Error; err != nil {
		t.Fatalf("insert legacy row error: %v", err)
	}

	list, err := repo.GetByUserID(ctx, 2)
	if err != nil {
		t.Fatalf("GetByUserID(2) error: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("GetByUserID(2) returned %d mixes, want 1", len(list))
	}
	got := list[0]
	want := mixdomain.Mix{
		ID:                 got.ID,
		UserID:             2,
		FirstIngredientID:  1,
		SecondIngredientID: 6,
		Amount:             1,
		DateTime:           dt,
		MixerID:            0,
		DurationSeconds:    0,
	}
	assertMixEqual(t, got, want)

	byID, err := repo.FindByID(ctx, got.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) error: %v", got.ID, err)
	}
	assertMixEqual(t, byID, want)

	var raw mixersqlite.Mix
	if err := db.Extract(ctx).First(&raw, got.ID).Error; err != nil {
		t.Fatalf("read raw legacy mix error: %v", err)
	}
	if raw.MixerID != nil {
		t.Fatalf("raw MixerID = %v, want NULL for legacy mix", *raw.MixerID)
	}
	if raw.DurationSeconds != 0 {
		t.Fatalf("raw DurationSeconds = %d, want 0 for legacy mix", raw.DurationSeconds)
	}
}

func TestAddDuplicateActiveMixerIsConflict(t *testing.T) {
	repo, _ := newTestRepo(t)
	ctx := context.Background()

	dt := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)
	first := mixdomain.Mix{
		UserID:             1,
		FirstIngredientID:  1,
		SecondIngredientID: 2,
		Amount:             1,
		DateTime:           dt,
		MixerID:            3,
		DurationSeconds:    10,
	}
	if err := repo.Add(ctx, &first); err != nil {
		t.Fatalf("first Add() error: %v", err)
	}

	second := mixdomain.Mix{
		UserID:             2,
		FirstIngredientID:  3,
		SecondIngredientID: 4,
		Amount:             5,
		DateTime:           dt,
		MixerID:            3,
		DurationSeconds:    20,
	}
	err := repo.Add(ctx, &second)
	ae := requireAppErr(t, err, apperr.KindConflict, lang.ErrorMixerBusy, lang.MessageMixerBusy)
	if !errors.Is(ae.Cause, gorm.ErrDuplicatedKey) {
		t.Errorf("Cause = %v, want chain wrapping gorm.ErrDuplicatedKey", ae.Cause)
	}
	if second.ID != 0 {
		t.Errorf("failed Add wrote ID %d to passed mix, want untouched 0", second.ID)
	}

	list1, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID(1) error: %v", err)
	}
	if len(list1) != 1 {
		t.Fatalf("GetByUserID(1) returned %d mixes, want 1", len(list1))
	}
	list2, err := repo.GetByUserID(ctx, 2)
	if err != nil {
		t.Fatalf("GetByUserID(2) error: %v", err)
	}
	if len(list2) != 0 {
		t.Fatalf("GetByUserID(2) returned %d mixes after failed duplicate Add, want 0", len(list2))
	}

	active, err := repo.FindActiveByMixerID(ctx, 3)
	if err != nil {
		t.Fatalf("FindActiveByMixerID(3) error: %v", err)
	}
	assertMixEqual(t, active, first)

	// Removing the active mix frees the mixer for a new insert.
	if err := repo.DeleteByIDOwned(ctx, first.ID, 1); err != nil {
		t.Fatalf("DeleteByIDOwned(%d, 1) error: %v", first.ID, err)
	}
	if err := repo.Add(ctx, &second); err != nil {
		t.Fatalf("Add() after freeing mixer error: %v", err)
	}
	if second.ID == 0 {
		t.Fatalf("Add() after freeing mixer did not assign an ID")
	}
	active, err = repo.FindActiveByMixerID(ctx, 3)
	if err != nil {
		t.Fatalf("FindActiveByMixerID(3) after re-add error: %v", err)
	}
	assertMixEqual(t, active, second)
}

func TestAddLegacyNullMixerDuplicatesAllowed(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	dt := time.Date(2026, 12, 25, 13, 0, 0, 0, time.UTC)
	a := mixdomain.Mix{UserID: 1, FirstIngredientID: 1, SecondIngredientID: 2, Amount: 1, DateTime: dt}
	b := mixdomain.Mix{UserID: 1, FirstIngredientID: 1, SecondIngredientID: 2, Amount: 2, DateTime: dt}
	for i, m := range []*mixdomain.Mix{&a, &b} {
		if err := repo.Add(ctx, m); err != nil {
			t.Fatalf("Add() legacy mix #%d error: %v", i+1, err)
		}
	}
	if a.ID == 0 || b.ID == 0 || a.ID == b.ID {
		t.Fatalf("legacy Add() ids = (%d, %d), want distinct positive ids", a.ID, b.ID)
	}

	// Direct inserts with NULL mixer_id are also allowed to repeat.
	seedMix(t, db, mixersqlite.Mix{UserID: 1, FirstIngredientID: uptr(1), SecondIngredientID: uptr(2), Amount: 3})
	seedMix(t, db, mixersqlite.Mix{UserID: 1, FirstIngredientID: uptr(1), SecondIngredientID: uptr(2), Amount: 4})

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID(1) error: %v", err)
	}
	if len(list) != 4 {
		t.Fatalf("GetByUserID(1) returned %d mixes, want 4", len(list))
	}
	for _, m := range list {
		if m.MixerID != 0 {
			t.Errorf("mix %d MixerID = %d, want 0 for NULL", m.ID, m.MixerID)
		}
	}
}

func TestAddNegativeDurationRejected(t *testing.T) {
	repo, _ := newTestRepo(t)
	ctx := context.Background()

	dt := time.Date(2026, 12, 25, 14, 0, 0, 0, time.UTC)
	mix := mixdomain.Mix{
		UserID:             1,
		FirstIngredientID:  1,
		SecondIngredientID: 2,
		Amount:             1,
		DateTime:           dt,
		MixerID:            2,
		DurationSeconds:    -1,
	}
	err := repo.Add(ctx, &mix)
	requireAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	if mix.ID != 0 {
		t.Errorf("failed Add wrote ID %d, want untouched 0", mix.ID)
	}

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID(1) error: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("negative duration stored %d rows, want 0", len(list))
	}
	_, err = repo.FindActiveByMixerID(ctx, 2)
	requireMixNotFound(t, err)
}

func TestFindActiveByMixerID(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	// Legacy mix (NULL mixer_id) must never be reported as active.
	seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(6),
		Amount:             1,
		DateTime:           time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC),
	})
	active4 := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             2,
		DateTime:           time.Date(2026, 12, 25, 9, 5, 0, 0, time.UTC),
		MixerID:            uptr(4),
		DurationSeconds:    24,
	})
	active5 := seedMix(t, db, mixersqlite.Mix{
		UserID:             2,
		FirstIngredientID:  uptr(3),
		SecondIngredientID: uptr(4),
		Amount:             3,
		DateTime:           time.Date(2026, 12, 25, 9, 10, 0, 0, time.UTC),
		MixerID:            uptr(5),
		DurationSeconds:    15,
	})

	got, err := repo.FindActiveByMixerID(ctx, 4)
	if err != nil {
		t.Fatalf("FindActiveByMixerID(4) error: %v", err)
	}
	assertMixEqual(t, got, domainFromSeed(t, active4))

	got, err = repo.FindActiveByMixerID(ctx, 5)
	if err != nil {
		t.Fatalf("FindActiveByMixerID(5) error: %v", err)
	}
	assertMixEqual(t, got, domainFromSeed(t, active5))

	// Idle mixers, unknown ids and mixer id 0 (never matches NULL rows) are NotFound.
	for _, mixerID := range []uint{1, 6, 999, 0} {
		got, err := repo.FindActiveByMixerID(ctx, mixerID)
		requireMixNotFound(t, err)
		if got != (mixdomain.Mix{}) {
			t.Errorf("FindActiveByMixerID(%d) returned %+v alongside NotFound, want zero mix", mixerID, got)
		}
	}
}

func TestGetByUserIDOrderedByIDAscAcrossMixers(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	seedMix(t, db, mixersqlite.Mix{
		UserID:             2,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             1,
		DateTime:           time.Date(2026, 12, 25, 9, 0, 0, 0, time.UTC),
	})
	first := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(2),
		Amount:             2,
		DateTime:           time.Date(2026, 12, 25, 9, 1, 0, 0, time.UTC),
		MixerID:            uptr(7),
		DurationSeconds:    24,
	})
	legacy := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(1),
		SecondIngredientID: uptr(6),
		Amount:             3,
		DateTime:           time.Date(2026, 12, 25, 9, 2, 0, 0, time.UTC),
	})
	last := seedMix(t, db, mixersqlite.Mix{
		UserID:             1,
		FirstIngredientID:  uptr(3),
		SecondIngredientID: uptr(4),
		Amount:             4,
		DateTime:           time.Date(2026, 12, 25, 9, 3, 0, 0, time.UTC),
		MixerID:            uptr(4),
		DurationSeconds:    15,
	})

	list, err := repo.GetByUserID(ctx, 1)
	if err != nil {
		t.Fatalf("GetByUserID(1) error: %v", err)
	}
	want := []mixdomain.Mix{
		domainFromSeed(t, first),
		domainFromSeed(t, legacy),
		domainFromSeed(t, last),
	}
	if len(list) != len(want) {
		t.Fatalf("GetByUserID(1) returned %d mixes, want %d", len(list), len(want))
	}
	for i := range want {
		assertMixEqual(t, list[i], want[i])
	}
	if list[0].ID >= list[1].ID || list[1].ID >= list[2].ID {
		t.Fatalf("GetByUserID(1) ids = [%d, %d, %d], want strictly ascending", list[0].ID, list[1].ID, list[2].ID)
	}
}

func TestMixerActiveIndexIsPartialUnique(t *testing.T) {
	_, db := newTestRepo(t)

	var sql string
	err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_mixes_mixer_active'").Scan(&sql).Error
	if err != nil {
		t.Fatalf("query sqlite_master error: %v", err)
	}
	if sql == "" {
		t.Fatalf("index idx_mixes_mixer_active not found in sqlite_master")
	}
	upper := strings.ToUpper(sql)
	if !strings.Contains(upper, "UNIQUE INDEX") {
		t.Errorf("idx_mixes_mixer_active sql = %q, want UNIQUE INDEX", sql)
	}
	if !strings.Contains(upper, "WHERE") || !strings.Contains(upper, "MIXER_ID IS NOT NULL") {
		t.Errorf("idx_mixes_mixer_active sql = %q, want partial index WHERE mixer_id IS NOT NULL", sql)
	}
}
