package sqlite_test

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	mixerssqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	mixersdomain "chem-factory/internal/modules/mixers/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"

	"gorm.io/gorm"
)

// mixRow is a minimal test-local model for the mixer module's mixes table.
// The mixers repo only asks whether a mixes row references a mixer
// (HasActiveMix / FindIdleForUser), so only mixer_id is needed here. Keeping
// the model local keeps this test self-contained and independent of the
// simultaneously evolving mixer module.
type mixRow struct {
	ID      uint  `gorm:"primaryKey;autoIncrement"`
	MixerID *uint `gorm:"index"`
}

func (mixRow) TableName() string { return "mixes" }

// newMixersTestDB opens a fresh temp-file SQLite database and migrates the
// Mixer model plus the minimal mixes table. It never touches sqlite.db.
func newMixersTestDB(t *testing.T) (*mixerssqlite.MixersRepo, *dbsqlite.Database) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "mixers_test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("sqlite.New(%q): %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close: %v", err)
		}
	})
	if err := db.DB().AutoMigrate(&mixerssqlite.Mixer{}, &mixRow{}); err != nil {
		t.Fatalf("AutoMigrate: %v", err)
	}
	return mixerssqlite.NewMixersRepo(db), db
}

func mustInsertSlot(t *testing.T, repo *mixerssqlite.MixersRepo, userID uint, slot, tier int, now time.Time) mixersdomain.Mixer {
	t.Helper()
	m, err := repo.InsertSlot(context.Background(), userID, slot, tier, now)
	if err != nil {
		t.Fatalf("InsertSlot(user=%d, slot=%d, tier=%d): %v", userID, slot, tier, err)
	}
	return m
}

// occupyMixer inserts a mixes row claiming mixerID, standing for either a
// mixing or a ready mix (the repo only cares whether a row exists).
func occupyMixer(t *testing.T, db *dbsqlite.Database, mixerID uint) {
	t.Helper()
	id := mixerID
	if err := db.DB().Create(&mixRow{MixerID: &id}).Error; err != nil {
		t.Fatalf("insert mixes fixture for mixer %d: %v", mixerID, err)
	}
}

func assertAppErr(t *testing.T, err error, kind apperr.Kind, name, message string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error (kind=%s name=%q), got nil", kind, name)
	}
	if got := apperr.KindOf(err); got != kind {
		t.Fatalf("KindOf(err) = %s, want %s (err=%v)", got, kind, err)
	}
	ae := apperr.From(err)
	if ae == nil {
		t.Fatal("apperr.From(err) = nil")
	}
	if ae.Name != name || ae.Message != message {
		t.Fatalf("error = (%q, %q), want (%q, %q)", ae.Name, ae.Message, name, message)
	}
	var target *apperr.Error
	if !errors.As(err, &target) || target == nil {
		t.Fatalf("errors.As(%v, *apperr.Error) failed", err)
	}
}

func assertMixerNotFound(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMixerNotFound, lang.MessageMixerNotFound)
}

func assertInternal(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	if apperr.From(err).Cause == nil {
		t.Fatal("Internal error has nil Cause")
	}
}

func assertConflictMaxMixers(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorMaxMixerSlots, lang.MessageMaxMixerSlots)
	if apperr.From(err).Cause == nil {
		t.Fatal("Conflict error has nil Cause")
	}
}

func TestListByUserOrdersBySlotAndIsolatesUsers(t *testing.T) {
	repo, _ := newMixersTestDB(t)
	ctx := context.Background()
	base := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	// Insert out of slot order so ordering cannot come from insertion order.
	mSlot3 := mustInsertSlot(t, repo, 1, 3, 0, base.Add(2*time.Minute))
	mSlot1 := mustInsertSlot(t, repo, 1, 1, 0, base)
	mSlot2 := mustInsertSlot(t, repo, 1, 2, 1, base.Add(time.Minute))
	mOther := mustInsertSlot(t, repo, 2, 1, 4, base.Add(3*time.Minute))
	upgradedAt := base.Add(30 * time.Minute)
	if err := repo.UpgradeTier(ctx, mSlot1.ID, 0, upgradedAt); err != nil {
		t.Fatalf("UpgradeTier(slot 1): %v", err)
	}

	list, err := repo.ListByUser(ctx, 1)
	if err != nil {
		t.Fatalf("ListByUser(1): %v", err)
	}
	if len(list) != 3 {
		t.Fatalf("len(ListByUser(1)) = %d, want 3: %+v", len(list), list)
	}
	wantSlots := []int{1, 2, 3}
	wantTiers := []int{1, 1, 0}
	for i, m := range list {
		if m.UserID != 1 {
			t.Errorf("list[%d].UserID = %d, want 1", i, m.UserID)
		}
		if m.SlotIndex != wantSlots[i] {
			t.Errorf("list[%d].SlotIndex = %d, want %d", i, m.SlotIndex, wantSlots[i])
		}
		if m.Tier != wantTiers[i] {
			t.Errorf("list[%d].Tier = %d, want %d", i, m.Tier, wantTiers[i])
		}
	}

	// Full field mapping of slot 1 (upgraded) and slot 2/3 (not upgraded).
	if list[0].ID != mSlot1.ID || !list[0].CreatedAt.Equal(base) {
		t.Errorf("slot 1 identity/created_at = (%d, %v), want (%d, %v)", list[0].ID, list[0].CreatedAt, mSlot1.ID, base)
	}
	if list[0].UpgradedAt == nil || !list[0].UpgradedAt.Equal(upgradedAt) {
		t.Errorf("slot 1 UpgradedAt = %v, want %v", list[0].UpgradedAt, upgradedAt)
	}
	if list[1].ID != mSlot2.ID || !list[1].CreatedAt.Equal(base.Add(time.Minute)) || list[1].UpgradedAt != nil {
		t.Errorf("slot 2 = %+v, want ID %d created %v upgraded nil", list[1], mSlot2.ID, base.Add(time.Minute))
	}
	if list[2].ID != mSlot3.ID || !list[2].CreatedAt.Equal(base.Add(2*time.Minute)) || list[2].UpgradedAt != nil {
		t.Errorf("slot 3 = %+v, want ID %d created %v upgraded nil", list[2], mSlot3.ID, base.Add(2*time.Minute))
	}

	// User 2 sees only its own mixer.
	other, err := repo.ListByUser(ctx, 2)
	if err != nil {
		t.Fatalf("ListByUser(2): %v", err)
	}
	if len(other) != 1 || other[0].ID != mOther.ID || other[0].Tier != 4 {
		t.Fatalf("ListByUser(2) = %+v, want only mixer %d tier 4", other, mOther.ID)
	}

	// No mixers: non-nil empty slice.
	empty, err := repo.ListByUser(ctx, 99)
	if err != nil {
		t.Fatalf("ListByUser(99): %v", err)
	}
	if empty == nil {
		t.Fatal("ListByUser(99) returned nil slice, want non-nil empty slice")
	}
	if len(empty) != 0 {
		t.Fatalf("len(ListByUser(99)) = %d, want 0", len(empty))
	}
}

func TestFindOwned(t *testing.T) {
	repo, _ := newMixersTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	own := mustInsertSlot(t, repo, 1, 2, 3, now)
	foreign := mustInsertSlot(t, repo, 2, 1, 0, now)

	got, err := repo.FindOwned(ctx, own.ID, 1)
	if err != nil {
		t.Fatalf("FindOwned(own): %v", err)
	}
	if got.ID != own.ID || got.UserID != 1 || got.SlotIndex != 2 || got.Tier != 3 || !got.CreatedAt.Equal(now) || got.UpgradedAt != nil {
		t.Fatalf("FindOwned(own) = %+v, want %+v", got, own)
	}

	// Foreign mixer owned by user 2: not disclosed to user 1.
	_, err = repo.FindOwned(ctx, foreign.ID, 1)
	assertMixerNotFound(t, err)

	// Own mixer requested by another user.
	_, err = repo.FindOwned(ctx, own.ID, 2)
	assertMixerNotFound(t, err)

	// Missing id and zero id.
	_, err = repo.FindOwned(ctx, 99999, 1)
	assertMixerNotFound(t, err)
	_, err = repo.FindOwned(ctx, 0, 1)
	assertMixerNotFound(t, err)
}

func TestCountOwned(t *testing.T) {
	repo, _ := newMixersTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	mustInsertSlot(t, repo, 1, 1, 0, now)
	mustInsertSlot(t, repo, 1, 2, 0, now)
	mustInsertSlot(t, repo, 1, 3, 0, now)
	mustInsertSlot(t, repo, 2, 1, 0, now)

	for _, tc := range []struct {
		userID uint
		want   int
	}{
		{1, 3},
		{2, 1},
		{3, 0},
	} {
		got, err := repo.CountOwned(ctx, tc.userID)
		if err != nil {
			t.Fatalf("CountOwned(%d): %v", tc.userID, err)
		}
		if got != tc.want {
			t.Errorf("CountOwned(%d) = %d, want %d", tc.userID, got, tc.want)
		}
	}
}

func TestFindIdleForUserPicksLowestFreeSlot(t *testing.T) {
	repo, db := newMixersTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	// No mixers at all → NotFound.
	_, err := repo.FindIdleForUser(ctx, 7)
	assertMixerNotFound(t, err)

	// Insert slots in an order where slot order differs from id order, so a
	// pick that ignores ORDER BY slot_index would return the wrong row.
	idSlot4 := mustInsertSlot(t, repo, 1, 4, 0, now).ID
	idSlot2 := mustInsertSlot(t, repo, 1, 2, 0, now).ID
	idSlot1 := mustInsertSlot(t, repo, 1, 1, 0, now).ID
	idSlot3 := mustInsertSlot(t, repo, 1, 3, 0, now).ID
	// Another user's idle mixer must never be returned for user 1.
	_ = mustInsertSlot(t, repo, 2, 1, 0, now)

	for _, tc := range []struct {
		name     string
		occupyID uint
		wantID   uint
		wantSlot int
	}{
		{"all idle picks slot 1", 0, idSlot1, 1},
		{"slot 1 busy picks slot 2", idSlot1, idSlot2, 2},
		{"slots 1-2 busy picks slot 3", idSlot2, idSlot3, 3},
		{"slots 1-3 busy picks slot 4", idSlot3, idSlot4, 4},
	} {
		if tc.occupyID != 0 {
			occupyMixer(t, db, tc.occupyID)
		}
		got, err := repo.FindIdleForUser(ctx, 1)
		if err != nil {
			t.Fatalf("%s: FindIdleForUser: %v", tc.name, err)
		}
		if got.ID != tc.wantID || got.SlotIndex != tc.wantSlot || got.UserID != 1 {
			t.Fatalf("%s: got mixer (id=%d slot=%d user=%d), want (id=%d slot=%d user=1)", tc.name, got.ID, got.SlotIndex, got.UserID, tc.wantID, tc.wantSlot)
		}
		if !got.CreatedAt.Equal(now) || got.UpgradedAt != nil {
			t.Fatalf("%s: unexpected created/upgraded fields: %+v", tc.name, got)
		}
	}

	// All four mixers busy → NotFound, even though user 2 has an idle mixer.
	occupyMixer(t, db, idSlot4)
	_, err = repo.FindIdleForUser(ctx, 1)
	assertMixerNotFound(t, err)

	// Legacy mixes (mixer_id NULL) and mixes of other users' mixers never
	// occupy a mixer.
	nullRow := mixRow{MixerID: nil}
	if err := db.DB().Create(&nullRow).Error; err != nil {
		t.Fatalf("insert legacy mix row: %v", err)
	}
	a := mustInsertSlot(t, repo, 3, 1, 0, now)
	b := mustInsertSlot(t, repo, 3, 2, 0, now)
	c := mustInsertSlot(t, repo, 3, 3, 0, now)
	d := mustInsertSlot(t, repo, 3, 4, 0, now)
	occupyMixer(t, db, a.ID) // slot 1 busy
	occupyMixer(t, db, c.ID) // slot 3 busy (ready or mixing, both count)
	other := mustInsertSlot(t, repo, 4, 1, 0, now)
	occupyMixer(t, db, other.ID) // user 4's mixer busy

	got, err := repo.FindIdleForUser(ctx, 3)
	if err != nil {
		t.Fatalf("FindIdleForUser(3): %v", err)
	}
	if got.ID != b.ID || got.SlotIndex != 2 {
		t.Fatalf("FindIdleForUser(3) = (id=%d slot=%d), want (id=%d slot=2)", got.ID, got.SlotIndex, b.ID)
	}
	occupyMixer(t, db, b.ID)
	got, err = repo.FindIdleForUser(ctx, 3)
	if err != nil {
		t.Fatalf("FindIdleForUser(3) after slot 2 busy: %v", err)
	}
	if got.ID != d.ID || got.SlotIndex != 4 {
		t.Fatalf("FindIdleForUser(3) = (id=%d slot=%d), want (id=%d slot=4)", got.ID, got.SlotIndex, d.ID)
	}
}

func TestInsertSlot(t *testing.T) {
	repo, db := newMixersTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	// Success: full field mapping and generated ID.
	got, err := repo.InsertSlot(ctx, 1, 1, 0, now)
	if err != nil {
		t.Fatalf("InsertSlot success: %v", err)
	}
	if got.ID == 0 || got.UserID != 1 || got.SlotIndex != 1 || got.Tier != 0 {
		t.Fatalf("InsertSlot returned %+v, want generated ID, user 1 slot 1 tier 0", got)
	}
	if !got.CreatedAt.Equal(now) {
		t.Fatalf("CreatedAt = %v, want %v", got.CreatedAt, now)
	}
	if got.UpgradedAt != nil {
		t.Fatalf("UpgradedAt = %v, want nil", got.UpgradedAt)
	}
	persisted, err := repo.FindOwned(ctx, got.ID, 1)
	if err != nil {
		t.Fatalf("FindOwned after insert: %v", err)
	}
	if persisted.ID != got.ID || persisted.SlotIndex != 1 || persisted.Tier != 0 || !persisted.CreatedAt.Equal(now) || persisted.UpgradedAt != nil {
		t.Fatalf("persisted %+v, want %+v", persisted, got)
	}

	// Same user, different slot is fine; different user, same slot is fine.
	mustInsertSlot(t, repo, 1, 2, 0, now)
	other := mustInsertSlot(t, repo, 2, 1, 5, now)
	if other.Tier != 5 || other.UserID != 2 || other.SlotIndex != 1 {
		t.Fatalf("user 2 slot 1 = %+v, want tier 5", other)
	}

	// Duplicate (user_id, slot_index) → Conflict(max mixers reached); the
	// existing row must stay untouched.
	_, err = repo.InsertSlot(ctx, 1, 1, 3, now.Add(time.Hour))
	assertConflictMaxMixers(t, err)
	existing, err := repo.FindOwned(ctx, got.ID, 1)
	if err != nil {
		t.Fatalf("FindOwned after duplicate: %v", err)
	}
	if existing.Tier != 0 || !existing.CreatedAt.Equal(now) || existing.UpgradedAt != nil {
		t.Fatalf("duplicate InsertSlot modified existing row: %+v", existing)
	}
	if n, err := repo.CountOwned(ctx, 1); err != nil || n != 2 {
		t.Fatalf("CountOwned(1) after duplicate = (%d, %v), want (2, nil)", n, err)
	}

	// Defensive validation: out-of-range slot/tier → Internal, nothing stored.
	for _, tc := range []struct {
		name string
		slot int
		tier int
	}{
		{"slot 0", 0, 0},
		{"slot -1", -1, 0},
		{"slot 5", 5, 0},
		{"tier -1", 1, -1},
		{"tier 8", 1, 8},
	} {
		_, err := repo.InsertSlot(ctx, 3, tc.slot, tc.tier, now)
		if err == nil {
			t.Errorf("%s: InsertSlot succeeded, want Internal error", tc.name)
			continue
		}
		assertInternal(t, err)
	}
	if n, err := repo.CountOwned(ctx, 3); err != nil || n != 0 {
		t.Fatalf("CountOwned(3) after invalid inserts = (%d, %v), want (0, nil)", n, err)
	}

	// The database CHECK constraints reject invalid rows written directly,
	// bypassing the repo validation.
	for i, tc := range []struct {
		name string
		slot int
		tier int
	}{
		{"check slot 0", 0, 0},
		{"check slot 5", 5, 0},
		{"check tier -1", 1, -1},
		{"check tier 8", 1, 8},
	} {
		row := mixerssqlite.Mixer{UserID: uint(100 + i), SlotIndex: tc.slot, Tier: tc.tier, CreatedAt: now}
		err := db.DB().Create(&row).Error
		if err == nil {
			t.Errorf("%s: direct insert succeeded, want CHECK constraint error", tc.name)
			continue
		}
		if !strings.Contains(strings.ToLower(err.Error()), "check constraint failed") {
			t.Errorf("%s: direct insert error = %v, want CHECK constraint failure", tc.name, err)
		}
	}

	// The unique index rejects a duplicate pair written directly as well.
	dupUser := uint(200)
	first := mixerssqlite.Mixer{UserID: dupUser, SlotIndex: 1, Tier: 0, CreatedAt: now}
	if err := db.DB().Create(&first).Error; err != nil {
		t.Fatalf("direct insert first row: %v", err)
	}
	second := mixerssqlite.Mixer{UserID: dupUser, SlotIndex: 1, Tier: 2, CreatedAt: now}
	if err := db.DB().Create(&second).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
		t.Fatalf("direct duplicate insert error = %v, want gorm.ErrDuplicatedKey", err)
	}
}

func TestUpgradeTier(t *testing.T) {
	repo, _ := newMixersTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)
	t2 := t0.Add(2 * time.Hour)
	t3 := t0.Add(3 * time.Hour)

	m := mustInsertSlot(t, repo, 1, 1, 0, t0)
	untouched := mustInsertSlot(t, repo, 1, 2, 0, t0)
	foreign := mustInsertSlot(t, repo, 2, 1, 0, t0)

	// 0 → 1, stamps upgraded_at and leaves created_at alone.
	if err := repo.UpgradeTier(ctx, m.ID, 0, t1); err != nil {
		t.Fatalf("UpgradeTier(0→1): %v", err)
	}
	got, err := repo.FindOwned(ctx, m.ID, 1)
	if err != nil {
		t.Fatalf("FindOwned after upgrade: %v", err)
	}
	if got.Tier != 1 {
		t.Fatalf("tier after upgrade = %d, want 1", got.Tier)
	}
	if got.UpgradedAt == nil || !got.UpgradedAt.Equal(t1) {
		t.Fatalf("UpgradedAt after upgrade = %v, want %v", got.UpgradedAt, t1)
	}
	if !got.CreatedAt.Equal(t0) {
		t.Fatalf("CreatedAt after upgrade = %v, want %v", got.CreatedAt, t0)
	}

	// 1 → 2 overwrites upgraded_at with the new timestamp.
	if err := repo.UpgradeTier(ctx, m.ID, 1, t2); err != nil {
		t.Fatalf("UpgradeTier(1→2): %v", err)
	}
	got, err = repo.FindOwned(ctx, m.ID, 1)
	if err != nil {
		t.Fatalf("FindOwned after second upgrade: %v", err)
	}
	if got.Tier != 2 || got.UpgradedAt == nil || !got.UpgradedAt.Equal(t2) {
		t.Fatalf("after second upgrade = (tier=%d upgraded_at=%v), want (2, %v)", got.Tier, got.UpgradedAt, t2)
	}

	// Other mixers are untouched by the conditional UPDATE.
	if other, err := repo.FindOwned(ctx, untouched.ID, 1); err != nil || other.Tier != 0 || other.UpgradedAt != nil {
		t.Fatalf("untouched mixer = (%+v, %v), want tier 0 upgraded nil", other, err)
	}

	// Stale tier (current is 2, caller says 0) → 0 rows → Internal, no change.
	if err := repo.UpgradeTier(ctx, m.ID, 0, t3); err == nil {
		t.Fatal("UpgradeTier with stale fromTier succeeded, want Internal error")
	} else {
		assertInternal(t, err)
	}
	// Stale tier above current (caller says 5) → Internal, no change.
	if err := repo.UpgradeTier(ctx, m.ID, 5, t3); err == nil {
		t.Fatal("UpgradeTier with wrong higher fromTier succeeded, want Internal error")
	} else {
		assertInternal(t, err)
	}
	// Non-existent mixer → Internal.
	if err := repo.UpgradeTier(ctx, 99999, 0, t3); err == nil {
		t.Fatal("UpgradeTier on missing mixer succeeded, want Internal error")
	} else {
		assertInternal(t, err)
	}
	// Ownership/captain mismatch: foreign mixer with a fromTier it does not
	// have (its tier is 0) → Internal, no change.
	if err := repo.UpgradeTier(ctx, foreign.ID, 4, t3); err == nil {
		t.Fatal("UpgradeTier on foreign mixer with wrong tier succeeded, want Internal error")
	} else {
		assertInternal(t, err)
	}

	// None of the failed calls may have mutated anything.
	got, err = repo.FindOwned(ctx, m.ID, 1)
	if err != nil {
		t.Fatalf("FindOwned after failed upgrades: %v", err)
	}
	if got.Tier != 2 || got.UpgradedAt == nil || !got.UpgradedAt.Equal(t2) {
		t.Fatalf("mixer mutated by failed upgrades: %+v", got)
	}
	if other, err := repo.FindOwned(ctx, foreign.ID, 2); err != nil || other.Tier != 0 || other.UpgradedAt != nil {
		t.Fatalf("foreign mixer mutated by failed upgrade: (%+v, %v)", other, err)
	}

	// Tier 7 is the maximum: attempting to upgrade it or to start from 6
	// fails as Internal and leaves the row at tier 7.
	max := mustInsertSlot(t, repo, 1, 3, 7, t0)
	for _, fromTier := range []int{7, 6} {
		if err := repo.UpgradeTier(ctx, max.ID, fromTier, t3); err == nil {
			t.Errorf("UpgradeTier(tier 7 mixer, fromTier=%d) succeeded, want Internal error", fromTier)
		} else {
			assertInternal(t, err)
		}
	}
	gotMax, err := repo.FindOwned(ctx, max.ID, 1)
	if err != nil {
		t.Fatalf("FindOwned(max tier): %v", err)
	}
	if gotMax.Tier != 7 || gotMax.UpgradedAt != nil {
		t.Fatalf("max-tier mixer after failed upgrades = %+v, want tier 7 upgraded nil", gotMax)
	}
}

func TestHasActiveMix(t *testing.T) {
	repo, db := newMixersTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	m1 := mustInsertSlot(t, repo, 1, 1, 0, now)
	m2 := mustInsertSlot(t, repo, 1, 2, 0, now)

	for _, tc := range []struct {
		name    string
		mixerID uint
		want    bool
	}{
		{"idle mixer 1", m1.ID, false},
		{"idle mixer 2", m2.ID, false},
		{"unknown mixer id", 99999, false},
	} {
		got, err := repo.HasActiveMix(ctx, tc.mixerID)
		if err != nil {
			t.Fatalf("%s: HasActiveMix: %v", tc.name, err)
		}
		if got != tc.want {
			t.Errorf("%s: HasActiveMix = %v, want %v", tc.name, got, tc.want)
		}
	}

	// A mixes row referencing the mixer marks it busy; a legacy NULL row does
	// not affect any mixer.
	occupyMixer(t, db, m1.ID)
	legacy := mixRow{MixerID: nil}
	if err := db.DB().Create(&legacy).Error; err != nil {
		t.Fatalf("insert legacy mix row: %v", err)
	}
	if got, err := repo.HasActiveMix(ctx, m1.ID); err != nil || !got {
		t.Fatalf("HasActiveMix(m1) = (%v, %v), want (true, nil)", got, err)
	}
	if got, err := repo.HasActiveMix(ctx, m2.ID); err != nil || got {
		t.Fatalf("HasActiveMix(m2) = (%v, %v), want (false, nil)", got, err)
	}

	occupyMixer(t, db, m2.ID)
	if got, err := repo.HasActiveMix(ctx, m2.ID); err != nil || !got {
		t.Fatalf("HasActiveMix(m2) = (%v, %v), want (true, nil)", got, err)
	}
}

func TestHasActiveMixMapsDBErrorToInternal(t *testing.T) {
	repo, db := newMixersTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)

	m := mustInsertSlot(t, repo, 1, 1, 0, now)
	if err := db.DB().Exec("DROP TABLE mixes").Error; err != nil {
		t.Fatalf("DROP TABLE mixes: %v", err)
	}
	got, err := repo.HasActiveMix(ctx, m.ID)
	if got {
		t.Fatal("HasActiveMix = true on DB error, want false")
	}
	if err == nil {
		t.Fatal("HasActiveMix succeeded with missing mixes table, want Internal error")
	}
	assertInternal(t, err)
}

func TestMixerTableSchemaConstraintsAndUniqueIndex(t *testing.T) {
	_, db := newMixersTestDB(t)

	var tableSQL string
	if err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'mixers'").Row().Scan(&tableSQL); err != nil {
		t.Fatalf("read mixers table SQL: %v", err)
	}
	for _, want := range []string{"CHECK", "slot_index", "tier", "created_at"} {
		if !strings.Contains(tableSQL, want) {
			t.Errorf("mixers table SQL missing %q: %s", want, tableSQL)
		}
	}

	// Unique composite index on (user_id, slot_index) with the exact name and
	// column order required by the design.
	var indexSQL string
	err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?", "idx_mixers_user_slot").Row().Scan(&indexSQL)
	if err != nil {
		t.Fatalf("read idx_mixers_user_slot SQL: %v", err)
	}
	upper := strings.ToUpper(indexSQL)
	if !strings.Contains(upper, "UNIQUE") || !strings.Contains(indexSQL, "user_id") || !strings.Contains(indexSQL, "slot_index") {
		t.Fatalf("idx_mixers_user_slot SQL = %q, want UNIQUE on (user_id, slot_index)", indexSQL)
	}
	if strings.Index(indexSQL, "user_id") > strings.Index(indexSQL, "slot_index") {
		t.Fatalf("idx_mixers_user_slot SQL = %q, want user_id before slot_index", indexSQL)
	}
}

func TestMixersRepoJoinsAmbientTransaction(t *testing.T) {
	repo, db := newMixersTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	errRollback := errors.New("rollback")

	// Inside WithTx the repo must use Extract(ctx) (the ambient transaction).
	// If it touched DB() instead, the pool-of-one connection would deadlock.
	err := db.WithTx(ctx, func(txCtx context.Context) error {
		if _, err := repo.InsertSlot(txCtx, 1, 1, 0, now); err != nil {
			return err
		}
		list, err := repo.ListByUser(txCtx, 1)
		if err != nil {
			return err
		}
		if len(list) != 1 || list[0].SlotIndex != 1 {
			return errors.New("inserted mixer not visible inside transaction")
		}
		// Duplicate inside the tx surfaces as Conflict through Extract.
		if _, err := repo.InsertSlot(txCtx, 1, 1, 0, now); err == nil {
			return errors.New("duplicate InsertSlot inside tx succeeded")
		} else if !apperr.Is(err, apperr.KindConflict) {
			return err
		}
		return errRollback
	})
	if !errors.Is(err, errRollback) {
		t.Fatalf("WithTx error = %v, want %v", err, errRollback)
	}

	list, err := repo.ListByUser(ctx, 1)
	if err != nil {
		t.Fatalf("ListByUser after rollback: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("mixers survived rollback: %+v", list)
	}
}
