package sqlite_test

import (
	"context"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"testing"
	"time"

	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	marketdomain "chem-factory/internal/modules/market/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"

	"gorm.io/gorm"
)

// openMarketTestDB opens a fresh temp SQLite database and registers Close
// cleanup. Tests AutoMigrate only the models they need so they do not depend
// on the migration package.
func openMarketTestDB(t *testing.T) *dbsqlite.Database {
	t.Helper()

	db, err := dbsqlite.New(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("sqlite.New: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close: %v", err)
		}
	})
	return db
}

func newMarketTestDB(t *testing.T) (*marketsqlite.MarketRepo, *dbsqlite.Database) {
	t.Helper()

	db := openMarketTestDB(t)
	if err := db.DB().AutoMigrate(&marketsqlite.Market{}); err != nil {
		t.Fatalf("AutoMigrate market: %v", err)
	}
	return marketsqlite.NewMarketRepo(db), db
}

// inMarketTx runs fn inside a WithTx transaction and returns its error.
func inMarketTx(db *dbsqlite.Database, fn func(ctx context.Context) error) error {
	return db.WithTx(context.Background(), fn)
}

// insertMarketRow inserts a fixture row through GORM and returns its ID.
func insertMarketRow(t *testing.T, db *dbsqlite.Database, m marketsqlite.Market) uint {
	t.Helper()
	if err := db.DB().Create(&m).Error; err != nil {
		t.Fatalf("insert market fixture: %v", err)
	}
	return m.ID
}

func assertAppErr(t *testing.T, err error, kind apperr.Kind, name, message string) {
	t.Helper()
	if err == nil {
		t.Fatalf("expected error (kind=%s name=%q), got nil", kind, name)
	}
	if !apperr.Is(err, kind) {
		t.Fatalf("kind = %s, want %s (err=%v)", apperr.KindOf(err), kind, err)
	}
	ae := apperr.From(err)
	if ae.Name != name {
		t.Fatalf("name = %q, want %q", ae.Name, name)
	}
	if ae.Message != message {
		t.Fatalf("message = %q, want %q", ae.Message, message)
	}
}

// workshopDue returns the Workshop NPC buyout due time used by these tests
// (20 seconds after the listing timestamp).
func workshopDue(t time.Time) time.Time { return t.Add(20 * time.Second) }

func TestTakePartialExactShortfallAndGone(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	seller := uint(7)
	id := insertMarketRow(t, db, marketsqlite.Market{
		UserID:     &seller,
		MaterialID: 11,
		Amount:     5,
		DateTime:   t0,
	})

	// Partial take: amount stays above zero, DateTime is untouched, soldOut=false.
	soldOut, err := repo.Take(ctx, id, 2)
	if err != nil {
		t.Fatalf("partial Take(2): %v", err)
	}
	if soldOut {
		t.Fatal("partial Take(2) soldOut = true, want false")
	}
	got, err := repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after partial Take: %v", err)
	}
	if got.Amount != 3 {
		t.Fatalf("amount after Take(2) = %d, want 3", got.Amount)
	}
	if !got.DateTime.Equal(t0) {
		t.Fatalf("DateTime after partial Take = %v, want %v", got.DateTime, t0)
	}

	soldOut, err = repo.Take(ctx, id, 1)
	if err != nil {
		t.Fatalf("partial Take(1): %v", err)
	}
	if soldOut {
		t.Fatal("partial Take(1) soldOut = true, want false")
	}
	got, err = repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after second partial Take: %v", err)
	}
	if got.Amount != 2 {
		t.Fatalf("amount after Take(1) = %d, want 2", got.Amount)
	}

	// Shortfall: conflict, row must remain intact.
	soldOut, err = repo.Take(ctx, id, 3)
	if soldOut {
		t.Fatal("shortfall Take(3) soldOut = true, want false")
	}
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
	got, err = repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after shortfall: %v", err)
	}
	if got.Amount != 2 {
		t.Fatalf("amount after shortfall = %d, want 2", got.Amount)
	}

	// Exact take deletes the row and reports soldOut=true.
	soldOut, err = repo.Take(ctx, id, 2)
	if err != nil {
		t.Fatalf("exact Take(2): %v", err)
	}
	if !soldOut {
		t.Fatal("exact Take(2) soldOut = false, want true")
	}
	_, err = repo.FindByID(ctx, id)
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMarketNotFound, lang.MessageMarketNotFound)

	// Gone: taking from a deleted listing is a conflict, not a not-found.
	soldOut, err = repo.Take(ctx, id, 1)
	if soldOut {
		t.Fatal("gone Take(1) soldOut = true, want false")
	}
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
}

func TestTakeAdminListing(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	// Admin listing: user_id NULL.
	id := insertMarketRow(t, db, marketsqlite.Market{
		UserID:     nil,
		MaterialID: 3,
		Amount:     2,
		DateTime:   time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC),
	})

	soldOut, err := repo.Take(ctx, id, 1)
	if err != nil {
		t.Fatalf("partial admin Take(1): %v", err)
	}
	if soldOut {
		t.Fatal("partial admin Take(1) soldOut = true, want false")
	}
	got, err := repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after partial admin Take: %v", err)
	}
	if got.Amount != 1 || got.UserID != 0 {
		t.Fatalf("admin listing after Take(1) = {UserID:%d Amount:%d}, want {UserID:0 Amount:1}", got.UserID, got.Amount)
	}

	soldOut, err = repo.Take(ctx, id, 1)
	if err != nil {
		t.Fatalf("exact admin Take(1): %v", err)
	}
	if !soldOut {
		t.Fatal("exact admin Take(1) soldOut = false, want true")
	}
	_, err = repo.FindByID(ctx, id)
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMarketNotFound, lang.MessageMarketNotFound)
}

func TestTakeRejectsNonPositiveAmount(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	seller := uint(7)
	id := insertMarketRow(t, db, marketsqlite.Market{
		UserID:     &seller,
		MaterialID: 11,
		Amount:     3,
		DateTime:   time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC),
	})

	for _, amount := range []int{0, -1, -100} {
		soldOut, err := repo.Take(ctx, id, amount)
		if soldOut {
			t.Fatalf("Take(%d) soldOut = true, want false", amount)
		}
		assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	}

	got, err := repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after rejected Takes: %v", err)
	}
	if got.Amount != 3 {
		t.Fatalf("amount after rejected Takes = %d, want 3", got.Amount)
	}
}

func TestAddOrIncreaseCappedRejectsInvalidInput(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC)

	cases := []struct {
		name        string
		userID      uint
		amount      int
		maxListed   int
		maxListings int
	}{
		{name: "zero user id", userID: 0, amount: 1, maxListed: 10, maxListings: 10},
		{name: "zero amount", userID: 1, amount: 0, maxListed: 10, maxListings: 10},
		{name: "negative amount", userID: 1, amount: -3, maxListed: 10, maxListings: 10},
		{name: "zero max listed", userID: 1, amount: 1, maxListed: 0, maxListings: 10},
		{name: "negative max listed", userID: 1, amount: 1, maxListed: -1, maxListings: 10},
		{name: "zero max listings", userID: 1, amount: 1, maxListed: 10, maxListings: 0},
		{name: "negative max listings", userID: 1, amount: 1, maxListed: 10, maxListings: -2},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var got error
			err := inMarketTx(db, func(txCtx context.Context) error {
				got = repo.AddOrIncreaseCapped(txCtx, tc.userID, 1, tc.amount, tc.maxListed, tc.maxListings, workshopDue(now), now)
				return nil
			})
			if err != nil {
				t.Fatalf("tx wrapper error: %v", err)
			}
			assertAppErr(t, got, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
		})
	}

	// A zero Workshop due time is a caller bug and is rejected like the other
	// invalid inputs, before any write.
	t.Run("zero workshop due time", func(t *testing.T) {
		var got error
		err := inMarketTx(db, func(txCtx context.Context) error {
			got = repo.AddOrIncreaseCapped(txCtx, 1, 1, 1, 10, 10, time.Time{}, now)
			return nil
		})
		if err != nil {
			t.Fatalf("tx wrapper error: %v", err)
		}
		assertAppErr(t, got, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	})

	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("Export returned %d rows after rejected calls, want 0", len(list))
	}
}

func TestAddOrIncreaseCappedRequiresTx(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC)

	// Outside WithTx the guard rejects the call before any write.
	err := repo.AddOrIncreaseCapped(ctx, 5, 2, 3, 10, 10, workshopDue(now), now)
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)

	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after outside-tx call: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("Export returned %d rows after outside-tx call, want 0", len(list))
	}

	// The same call succeeds inside a transaction.
	err = inMarketTx(db, func(txCtx context.Context) error {
		return repo.AddOrIncreaseCapped(txCtx, 5, 2, 3, 10, 10, workshopDue(now), now)
	})
	if err != nil {
		t.Fatalf("AddOrIncreaseCapped inside tx: %v", err)
	}
	list, err = repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after tx call: %v", err)
	}
	if len(list) != 1 || list[0].UserID != 5 || list[0].MaterialID != 2 || list[0].Amount != 3 {
		t.Fatalf("Export = %+v, want one {UserID:5 MaterialID:2 Amount:3} row", list)
	}
}

func TestAddOrIncreaseCappedInsertsThenAccumulates(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t1 := time.Date(2026, 2, 3, 4, 5, 6, 123456789, time.UTC)
	t2 := t1.Add(2 * time.Hour)

	tx := func(userID, materialID uint, amount int, now time.Time) error {
		return inMarketTx(db, func(txCtx context.Context) error {
			return repo.AddOrIncreaseCapped(txCtx, userID, materialID, amount, 10, 10, workshopDue(now), now)
		})
	}

	if err := tx(5, 2, 3, t1); err != nil {
		t.Fatalf("insert AddOrIncreaseCapped: %v", err)
	}
	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after insert: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("Export after insert returned %d rows, want 1", len(list))
	}
	inserted := list[0]
	if inserted.ID == 0 {
		t.Fatal("inserted listing has zero ID")
	}
	if inserted.UserID != 5 || inserted.MaterialID != 2 || inserted.Amount != 3 {
		t.Fatalf("inserted listing = {UserID:%d MaterialID:%d Amount:%d}, want {5 2 3}",
			inserted.UserID, inserted.MaterialID, inserted.Amount)
	}
	if !inserted.DateTime.Equal(t1) {
		t.Fatalf("inserted DateTime = %v, want %v", inserted.DateTime, t1)
	}

	// Second call for the same pair accumulates amount and keeps DateTime.
	if err := tx(5, 2, 4, t2); err != nil {
		t.Fatalf("accumulate AddOrIncreaseCapped: %v", err)
	}
	list, err = repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after accumulate: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("Export after accumulate returned %d rows, want 1", len(list))
	}
	accumulated := list[0]
	if accumulated.ID != inserted.ID {
		t.Fatalf("accumulated ID = %d, want %d", accumulated.ID, inserted.ID)
	}
	if accumulated.Amount != 7 {
		t.Fatalf("amount after accumulate = %d, want 7", accumulated.Amount)
	}
	if !accumulated.DateTime.Equal(t1) {
		t.Fatalf("DateTime after accumulate = %v, want original %v", accumulated.DateTime, t1)
	}

	// Different user or material pairs produce separate rows.
	if err := tx(5, 3, 1, t2); err != nil {
		t.Fatalf("AddOrIncreaseCapped different material: %v", err)
	}
	if err := tx(6, 2, 5, t2); err != nil {
		t.Fatalf("AddOrIncreaseCapped different user: %v", err)
	}
	list, err = repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after distinct pairs: %v", err)
	}
	if len(list) != 3 {
		t.Fatalf("Export after distinct pairs returned %d rows, want 3", len(list))
	}

	type pair struct{ userID, materialID uint }
	amounts := make(map[pair]int, len(list))
	for _, m := range list {
		amounts[pair{m.UserID, m.MaterialID}] = m.Amount
	}
	want := map[pair]int{
		{5, 2}: 7,
		{5, 3}: 1,
		{6, 2}: 5,
	}
	for k, wantAmount := range want {
		if amounts[k] != wantAmount {
			t.Errorf("amount for %+v = %d, want %d", k, amounts[k], wantAmount)
		}
	}
}

func TestAddOrIncreaseCappedListingCapRollsBack(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC)

	tx := func(userID, materialID uint, amount, maxListed int) error {
		return inMarketTx(db, func(txCtx context.Context) error {
			return repo.AddOrIncreaseCapped(txCtx, userID, materialID, amount, maxListed, 10, workshopDue(t0), t0)
		})
	}

	// Seed a listing at 7.
	if err := tx(5, 2, 7, 10); err != nil {
		t.Fatalf("seed listing: %v", err)
	}

	// 7 + 4 > 10 → step (b): conflict listing limit reached; WithTx rolls back.
	err := tx(5, 2, 4, 10)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorListingLimitReached, lang.MessageListingLimitReached)

	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after cap conflict: %v", err)
	}
	if len(list) != 1 || list[0].Amount != 7 {
		t.Fatalf("Export after cap conflict = %+v, want one row with amount 7", list)
	}

	// 7 + 3 == 10 is allowed (boundary: amount + ? <= maxListed).
	if err := tx(5, 2, 3, 10); err != nil {
		t.Fatalf("accumulate to exact cap: %v", err)
	}
	got, err := repo.FindByID(ctx, list[0].ID)
	if err != nil {
		t.Fatalf("FindByID at cap: %v", err)
	}
	if got.Amount != 10 {
		t.Fatalf("amount at cap = %d, want 10", got.Amount)
	}

	// 10 + 1 > 10 on an existing listing → conflict listing limit reached.
	err = tx(5, 2, 1, 10)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorListingLimitReached, lang.MessageListingLimitReached)

	// The limit is the caller-provided maxListed, not a hardcoded 10.
	if err := tx(8, 4, 3, 5); err != nil {
		t.Fatalf("custom cap insert: %v", err)
	}
	if err := tx(8, 4, 2, 5); err != nil {
		t.Fatalf("custom cap accumulate to 5: %v", err)
	}
	err = tx(8, 4, 1, 5)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorListingLimitReached, lang.MessageListingLimitReached)

	amount, found, err := repo.GetUserListingAmount(ctx, 8, 4)
	if err != nil {
		t.Fatalf("GetUserListingAmount(8,4): %v", err)
	}
	if !found || amount != 5 {
		t.Fatalf("GetUserListingAmount(8,4) = (%d,%v), want (5,true)", amount, found)
	}
	if n, err := repo.CountUserListings(ctx, 8); err != nil || n != 1 {
		t.Fatalf("CountUserListings(8) = (%d,%v), want (1,nil)", n, err)
	}
	if n, err := repo.CountUserListings(ctx, 5); err != nil || n != 1 {
		t.Fatalf("CountUserListings(5) = (%d,%v), want (1,nil)", n, err)
	}
}

func TestAddOrIncreaseCappedSlotsFull(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 2, 3, 4, 5, 6, 0, time.UTC)

	tx := func(userID, materialID uint, amount, maxListings int) error {
		return inMarketTx(db, func(txCtx context.Context) error {
			return repo.AddOrIncreaseCapped(txCtx, userID, materialID, amount, 10, maxListings, workshopDue(t0), t0)
		})
	}

	// Fill user 1's 10 spaces with distinct materials.
	if err := inMarketTx(db, func(txCtx context.Context) error {
		for materialID := uint(1); materialID <= 10; materialID++ {
			if err := repo.AddOrIncreaseCapped(txCtx, 1, materialID, 1, 10, 10, workshopDue(t0), t0); err != nil {
				return fmt.Errorf("material %d: %w", materialID, err)
			}
		}
		return nil
	}); err != nil {
		t.Fatalf("fill 10 listings: %v", err)
	}
	if n, err := repo.CountUserListings(ctx, 1); err != nil || n != 10 {
		t.Fatalf("CountUserListings(1) = (%d,%v), want (10,nil)", n, err)
	}

	// 11th distinct material → step (c): 409 no free market spaces, rollback.
	err := tx(1, 11, 1, 10)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorMarketSlotsFull, lang.MessageMarketSlotsFull)
	if n, err := repo.CountUserListings(ctx, 1); err != nil || n != 10 {
		t.Fatalf("CountUserListings(1) after slots full = (%d,%v), want (10,nil)", n, err)
	}
	if _, found, err := repo.GetUserListingAmount(ctx, 1, 11); err != nil || found {
		t.Fatalf("GetUserListingAmount(1,11) = (found=%v, err=%v), want (false,nil)", found, err)
	}

	// At the slot limit, accumulating into an existing listing still works:
	// the update path runs before the count check.
	if err := tx(1, 5, 2, 10); err != nil {
		t.Fatalf("accumulate at slot limit: %v", err)
	}
	amount, found, err := repo.GetUserListingAmount(ctx, 1, 5)
	if err != nil || !found || amount != 3 {
		t.Fatalf("GetUserListingAmount(1,5) = (%d,%v,%v), want (3,true,nil)", amount, found, err)
	}

	// The slot count is per user: user 2 still has all spaces available.
	if err := tx(2, 1, 1, 10); err != nil {
		t.Fatalf("user 2 first listing: %v", err)
	}
	if n, err := repo.CountUserListings(ctx, 2); err != nil || n != 1 {
		t.Fatalf("CountUserListings(2) = (%d,%v), want (1,nil)", n, err)
	}

	// maxListings is the caller-provided limit: user 3 with maxListings=2.
	if err := tx(3, 1, 1, 2); err != nil {
		t.Fatalf("user 3 listing 1: %v", err)
	}
	if err := tx(3, 2, 1, 2); err != nil {
		t.Fatalf("user 3 listing 2: %v", err)
	}
	err = tx(3, 3, 1, 2)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorMarketSlotsFull, lang.MessageMarketSlotsFull)
	if n, err := repo.CountUserListings(ctx, 3); err != nil || n != 2 {
		t.Fatalf("CountUserListings(3) = (%d,%v), want (2,nil)", n, err)
	}
}

func TestAddOrIncreaseCappedIgnoresAdminRows(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)

	// Admin listing via repo.Add: UserID 0 is persisted as NULL.
	if err := repo.Add(ctx, marketdomain.Market{
		UserID:     0,
		MaterialID: 9,
		Amount:     4,
		DateTime:   t0,
	}); err != nil {
		t.Fatalf("Add admin listing: %v", err)
	}
	// A second admin listing for the same material is allowed (partial index).
	insertMarketRow(t, db, marketsqlite.Market{
		UserID:     nil,
		MaterialID: 9,
		Amount:     6,
		DateTime:   t0,
	})

	// Admin rows never count toward or match any user (including user id 0).
	if n, err := repo.CountUserListings(ctx, 12); err != nil || n != 0 {
		t.Fatalf("CountUserListings(12) before user listings = (%d,%v), want (0,nil)", n, err)
	}
	if n, err := repo.CountUserListings(ctx, 0); err != nil || n != 0 {
		t.Fatalf("CountUserListings(0) = (%d,%v), want (0,nil)", n, err)
	}
	if amount, found, err := repo.GetUserListingAmount(ctx, 12, 9); err != nil || found || amount != 0 {
		t.Fatalf("GetUserListingAmount(12,9) before insert = (%d,%v,%v), want (0,false,nil)", amount, found, err)
	}
	if amount, found, err := repo.GetUserListingAmount(ctx, 0, 9); err != nil || found || amount != 0 {
		t.Fatalf("GetUserListingAmount(0,9) = (%d,%v,%v), want (0,false,nil)", amount, found, err)
	}

	// User 12 inserts then accumulates on the same material as the admin rows.
	if err := inMarketTx(db, func(txCtx context.Context) error {
		if err := repo.AddOrIncreaseCapped(txCtx, 12, 9, 2, 10, 10, workshopDue(t0), t0); err != nil {
			return err
		}
		return repo.AddOrIncreaseCapped(txCtx, 12, 9, 3, 10, 10, workshopDue(t0.Add(time.Hour)), t0.Add(time.Hour))
	}); err != nil {
		t.Fatalf("user listing insert+accumulate alongside admin rows: %v", err)
	}

	// Admin rows are untouched and still NULL-owned.
	var adminRows []marketsqlite.Market
	if err := db.DB().Where("user_id IS NULL AND material_id = ?", 9).Order("amount").Find(&adminRows).Error; err != nil {
		t.Fatalf("load admin rows: %v", err)
	}
	if len(adminRows) != 2 || adminRows[0].Amount != 4 || adminRows[1].Amount != 6 {
		t.Fatalf("admin rows = %+v, want two rows with amounts 4 and 6 unchanged", adminRows)
	}
	amount, found, err := repo.GetUserListingAmount(ctx, 12, 9)
	if err != nil || !found || amount != 5 {
		t.Fatalf("GetUserListingAmount(12,9) = (%d,%v,%v), want (5,true,nil)", amount, found, err)
	}
	if n, err := repo.CountUserListings(ctx, 12); err != nil || n != 1 {
		t.Fatalf("CountUserListings(12) = (%d,%v), want (1,nil)", n, err)
	}

	// Two admin rows do not consume user 12's spaces: 9 more distinct user
	// listings still fit, reaching exactly 10 user listings (12 rows total).
	if err := inMarketTx(db, func(txCtx context.Context) error {
		for materialID := uint(100); materialID <= 108; materialID++ {
			if err := repo.AddOrIncreaseCapped(txCtx, 12, materialID, 1, 10, 10, workshopDue(t0), t0); err != nil {
				return fmt.Errorf("material %d: %w", materialID, err)
			}
		}
		return nil
	}); err != nil {
		t.Fatalf("fill user 12 to 10 spaces with admin rows present: %v", err)
	}
	if n, err := repo.CountUserListings(ctx, 12); err != nil || n != 10 {
		t.Fatalf("CountUserListings(12) at full = (%d,%v), want (10,nil)", n, err)
	}
	var total int64
	if err := db.DB().Model(&marketsqlite.Market{}).Count(&total).Error; err != nil {
		t.Fatalf("count all market rows: %v", err)
	}
	if total != 12 {
		t.Fatalf("total market rows = %d, want 12 (2 admin + 10 user)", total)
	}
	// One more distinct material is rejected: admin rows were not counted, so
	// the user's own 10 listings are what filled the spaces.
	err = inMarketTx(db, func(txCtx context.Context) error {
		return repo.AddOrIncreaseCapped(txCtx, 12, 109, 1, 10, 10, workshopDue(t0), t0)
	})
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorMarketSlotsFull, lang.MessageMarketSlotsFull)
}

func TestAddOrIncreaseCappedDuplicateKeyIsDefensiveConflict(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)

	// A BEFORE INSERT trigger that races in a duplicate row for user 99 makes
	// step (d) hit the partial unique index, exercising the defensive
	// ErrDuplicatedKey → 409 listing limit reached branch. Returning the
	// conflict from WithTx rolls the trigger's row back too.
	if err := db.DB().Exec(`
CREATE TRIGGER market_dup_before_insert
BEFORE INSERT ON market
WHEN NEW.user_id = 99
BEGIN
	INSERT INTO market (user_id, material_id, amount, date_time)
	VALUES (NEW.user_id, NEW.material_id, NEW.amount, NEW.date_time);
END`).Error; err != nil {
		t.Fatalf("create trigger: %v", err)
	}

	err := inMarketTx(db, func(txCtx context.Context) error {
		return repo.AddOrIncreaseCapped(txCtx, 99, 1, 2, 10, 10, workshopDue(now), now)
	})
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorListingLimitReached, lang.MessageListingLimitReached)

	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after defensive duplicate: %v", err)
	}
	if len(list) != 0 {
		t.Fatalf("Export after defensive duplicate = %+v, want empty (rollback)", list)
	}
	if n, err := repo.CountUserListings(ctx, 99); err != nil || n != 0 {
		t.Fatalf("CountUserListings(99) = (%d,%v), want (0,nil)", n, err)
	}
}

func TestPartialUniqueIndexExistsAndPreventsUserDuplicates(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 4, 5, 6, 7, 8, 0, time.UTC)

	// The partial unique index must exist in the schema with its WHERE clause.
	var indexSQL string
	if err := db.DB().Raw(
		"SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?",
		"idx_market_user_material",
	).Scan(&indexSQL).Error; err != nil {
		t.Fatalf("query sqlite_master: %v", err)
	}
	if indexSQL == "" {
		t.Fatal("index idx_market_user_material not found in sqlite_master")
	}
	compact := strings.NewReplacer("`", "", " ", "", "\n", "", "\t", "").Replace(strings.ToUpper(indexSQL))
	if !strings.Contains(compact, "CREATEUNIQUEINDEX") {
		t.Fatalf("index is not unique: %s", indexSQL)
	}
	if !strings.Contains(compact, "ONMARKET(USER_ID,MATERIAL_ID)") {
		t.Fatalf("index columns are not (user_id, material_id): %s", indexSQL)
	}
	if !strings.Contains(compact, "WHEREUSER_IDISNOTNULL") {
		t.Fatalf("index lacks WHERE user_id IS NOT NULL predicate: %s", indexSQL)
	}

	// Two calls accumulate into one row instead of duplicating it.
	if err := inMarketTx(db, func(txCtx context.Context) error {
		if err := repo.AddOrIncreaseCapped(txCtx, 3, 4, 1, 10, 10, workshopDue(t0), t0); err != nil {
			return err
		}
		return repo.AddOrIncreaseCapped(txCtx, 3, 4, 1, 10, 10, workshopDue(t0.Add(time.Minute)), t0.Add(time.Minute))
	}); err != nil {
		t.Fatalf("AddOrIncreaseCapped pair: %v", err)
	}

	// A raw duplicate user listing is rejected by the unique index.
	uid := uint(3)
	dup := marketsqlite.Market{UserID: &uid, MaterialID: 4, Amount: 1, DateTime: t0}
	if err := db.DB().Create(&dup).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
		t.Fatalf("duplicate user listing error = %v, want gorm.ErrDuplicatedKey", err)
	}

	// repo.Add is a plain insert, so a duplicate user listing surfaces as Internal.
	err := repo.Add(ctx, marketdomain.Market{UserID: 3, MaterialID: 4, Amount: 1, DateTime: t0})
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)

	var count int64
	if err := db.DB().Model(&marketsqlite.Market{}).
		Where("user_id = ? AND material_id = ?", 3, 4).
		Count(&count).Error; err != nil {
		t.Fatalf("count user rows: %v", err)
	}
	if count != 1 {
		t.Fatalf("user rows for (3,4) = %d, want 1", count)
	}

	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export: %v", err)
	}
	if len(list) != 1 || list[0].Amount != 2 {
		t.Fatalf("Export = %+v, want one row with amount 2", list)
	}
}

func TestCountUserListingsAndGetUserListingAmount(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 6, 7, 8, 9, 10, 0, time.UTC)

	fixtures := []marketdomain.Market{
		{UserID: 0, MaterialID: 10, Amount: 4, DateTime: t0}, // admin → NULL
		{UserID: 0, MaterialID: 11, Amount: 5, DateTime: t0}, // admin → NULL
		{UserID: 1, MaterialID: 10, Amount: 6, DateTime: t0},
		{UserID: 1, MaterialID: 11, Amount: 2, DateTime: t0},
		{UserID: 2, MaterialID: 10, Amount: 1, DateTime: t0},
	}
	for _, m := range fixtures {
		if err := repo.Add(ctx, m); err != nil {
			t.Fatalf("seed fixture %+v: %v", m, err)
		}
	}

	counts := []struct {
		userID uint
		want   int
	}{
		{userID: 1, want: 2},
		{userID: 2, want: 1},
		{userID: 3, want: 0},
		{userID: 0, want: 0}, // admin rows are NULL and never counted
	}
	for _, tc := range counts {
		got, err := repo.CountUserListings(ctx, tc.userID)
		if err != nil {
			t.Fatalf("CountUserListings(%d): %v", tc.userID, err)
		}
		if got != tc.want {
			t.Errorf("CountUserListings(%d) = %d, want %d", tc.userID, got, tc.want)
		}
	}

	amounts := []struct {
		userID, materialID uint
		wantAmount         int
		wantFound          bool
	}{
		{userID: 1, materialID: 10, wantAmount: 6, wantFound: true},
		{userID: 1, materialID: 11, wantAmount: 2, wantFound: true},
		{userID: 1, materialID: 12, wantAmount: 0, wantFound: false},
		{userID: 2, materialID: 11, wantAmount: 0, wantFound: false},
		{userID: 0, materialID: 10, wantAmount: 0, wantFound: false}, // admin rows never match
	}
	for _, tc := range amounts {
		got, found, err := repo.GetUserListingAmount(ctx, tc.userID, tc.materialID)
		if err != nil {
			t.Fatalf("GetUserListingAmount(%d,%d): %v", tc.userID, tc.materialID, err)
		}
		if got != tc.wantAmount || found != tc.wantFound {
			t.Errorf("GetUserListingAmount(%d,%d) = (%d,%v), want (%d,%v)",
				tc.userID, tc.materialID, got, found, tc.wantAmount, tc.wantFound)
		}
	}

	// DB errors map to Internal on both read helpers.
	if err := db.DB().Exec("DROP TABLE market").Error; err != nil {
		t.Fatalf("drop market table: %v", err)
	}
	_, err := repo.CountUserListings(ctx, 1)
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	_, _, err = repo.GetUserListingAmount(ctx, 1, 10)
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
}

func TestExportFindByIDAdminExistsAndPointerConversion(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()

	// Empty export stays an empty, non-nil slice.
	empty, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export empty: %v", err)
	}
	if empty == nil {
		t.Fatal("Export on empty table returned nil slice, want non-nil empty slice")
	}
	if len(empty) != 0 {
		t.Fatalf("Export on empty table returned %d rows, want 0", len(empty))
	}

	t0 := time.Date(2026, 5, 6, 7, 8, 9, 0, time.UTC)
	t1 := t0.Add(time.Minute)

	// Admin listing through repo.Add: UserID 0 stored as NULL.
	if err := repo.Add(ctx, marketdomain.Market{
		UserID:     0,
		MaterialID: 21,
		Amount:     8,
		DateTime:   t0,
	}); err != nil {
		t.Fatalf("Add admin listing: %v", err)
	}
	// User listing through repo.Add: UserID stored as a value.
	if err := repo.Add(ctx, marketdomain.Market{
		UserID:     42,
		MaterialID: 22,
		Amount:     2,
		DateTime:   t1,
	}); err != nil {
		t.Fatalf("Add user listing: %v", err)
	}

	// Raw pointer storage: admin NULL, user 42.
	var adminNullCount, userValueCount int64
	if err := db.DB().Model(&marketsqlite.Market{}).
		Where("material_id = ? AND user_id IS NULL", 21).
		Count(&adminNullCount).Error; err != nil {
		t.Fatalf("count NULL admin rows: %v", err)
	}
	if adminNullCount != 1 {
		t.Fatalf("admin rows with NULL user_id = %d, want 1", adminNullCount)
	}
	if err := db.DB().Model(&marketsqlite.Market{}).
		Where("material_id = ? AND user_id = ?", 22, 42).
		Count(&userValueCount).Error; err != nil {
		t.Fatalf("count user rows: %v", err)
	}
	if userValueCount != 1 {
		t.Fatalf("user rows with user_id 42 = %d, want 1", userValueCount)
	}

	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export: %v", err)
	}
	if len(list) != 2 {
		t.Fatalf("Export returned %d rows, want 2", len(list))
	}
	byMaterial := make(map[uint]marketdomain.Market, len(list))
	for _, m := range list {
		byMaterial[m.MaterialID] = m
	}
	admin, ok := byMaterial[21]
	if !ok {
		t.Fatal("Export missing admin listing (material 21)")
	}
	if admin.ID == 0 || admin.UserID != 0 || admin.Amount != 8 {
		t.Fatalf("exported admin listing = %+v, want UserID 0 Amount 8 with an ID", admin)
	}
	if !admin.DateTime.Equal(t0) {
		t.Fatalf("admin DateTime = %v, want %v", admin.DateTime, t0)
	}
	user, ok := byMaterial[22]
	if !ok {
		t.Fatal("Export missing user listing (material 22)")
	}
	if user.ID == 0 || user.UserID != 42 || user.Amount != 2 {
		t.Fatalf("exported user listing = %+v, want UserID 42 Amount 2 with an ID", user)
	}
	if !user.DateTime.Equal(t1) {
		t.Fatalf("user DateTime = %v, want %v", user.DateTime, t1)
	}

	// FindByID applies the same pointer conversion: NULL → 0, value → 42.
	gotAdmin, err := repo.FindByID(ctx, admin.ID)
	if err != nil {
		t.Fatalf("FindByID admin: %v", err)
	}
	if gotAdmin.ID != admin.ID || gotAdmin.UserID != 0 || gotAdmin.MaterialID != 21 ||
		gotAdmin.Amount != 8 || !gotAdmin.DateTime.Equal(t0) {
		t.Fatalf("FindByID admin = %+v, want %+v with UserID 0", gotAdmin, admin)
	}
	gotUser, err := repo.FindByID(ctx, user.ID)
	if err != nil {
		t.Fatalf("FindByID user: %v", err)
	}
	if gotUser.ID != user.ID || gotUser.UserID != 42 || gotUser.MaterialID != 22 ||
		gotUser.Amount != 2 || !gotUser.DateTime.Equal(t1) {
		t.Fatalf("FindByID user = %+v, want %+v", gotUser, user)
	}

	// FindByID on missing IDs maps to NotFound market not found.
	missingID := admin.ID + user.ID + 1000
	_, err = repo.FindByID(ctx, missingID)
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMarketNotFound, lang.MessageMarketNotFound)
	_, err = repo.FindByID(ctx, 0)
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMarketNotFound, lang.MessageMarketNotFound)

	// CheckAdminMarketExists distinguishes admin rows, user-only rows, and absent materials.
	exists, err := repo.CheckAdminMarketExists(ctx, 21)
	if err != nil {
		t.Fatalf("CheckAdminMarketExists(21): %v", err)
	}
	if !exists {
		t.Fatal("CheckAdminMarketExists(21) = false, want true")
	}
	exists, err = repo.CheckAdminMarketExists(ctx, 22)
	if err != nil {
		t.Fatalf("CheckAdminMarketExists(22): %v", err)
	}
	if exists {
		t.Fatal("CheckAdminMarketExists(22) = true, want false (only a user listing exists)")
	}
	exists, err = repo.CheckAdminMarketExists(ctx, 999)
	if err != nil {
		t.Fatalf("CheckAdminMarketExists(999): %v", err)
	}
	if exists {
		t.Fatal("CheckAdminMarketExists(999) = true, want false")
	}
}

func ptrMarketTime(t time.Time) *time.Time { return &t }

func TestAddOrIncreaseCappedSetsAndResetsWorkshopTimer(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 7, 8, 9, 10, 11, 123456789, time.UTC)
	due1 := t0.Add(20 * time.Second)
	due2 := t0.Add(time.Hour)
	due3 := due2.Add(-30 * time.Second)

	call := func(amount int, due, now time.Time) {
		t.Helper()
		if err := inMarketTx(db, func(txCtx context.Context) error {
			return repo.AddOrIncreaseCapped(txCtx, 5, 2, amount, 10, 10, due, now)
		}); err != nil {
			t.Fatalf("AddOrIncreaseCapped(amount=%d due=%v now=%v): %v", amount, due, now, err)
		}
	}

	// Insert stores npc_buy_at alongside the creation timestamp.
	call(3, due1, t0)
	list, err := repo.Export(ctx)
	if err != nil {
		t.Fatalf("Export after insert: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("Export after insert returned %d rows, want 1", len(list))
	}
	id := list[0].ID
	if list[0].NPCBuyAt == nil || !list[0].NPCBuyAt.Equal(due1) {
		t.Fatalf("Export NPCBuyAt = %v, want %v", list[0].NPCBuyAt, due1)
	}
	got, err := repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after insert: %v", err)
	}
	if got.NPCBuyAt == nil || !got.NPCBuyAt.Equal(due1) {
		t.Fatalf("FindByID NPCBuyAt = %v, want %v", got.NPCBuyAt, due1)
	}
	if !got.DateTime.Equal(t0) || got.Amount != 3 {
		t.Fatalf("FindByID after insert = %+v, want amount 3 DateTime %v", got, t0)
	}

	// Accumulating units resets npc_buy_at to the new due time and keeps
	// DateTime unchanged.
	call(4, due2, t0.Add(5*time.Minute))
	got, err = repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after accumulate: %v", err)
	}
	if got.Amount != 7 {
		t.Fatalf("amount after accumulate = %d, want 7", got.Amount)
	}
	if got.NPCBuyAt == nil || !got.NPCBuyAt.Equal(due2) {
		t.Fatalf("NPCBuyAt after accumulate = %v, want reset to %v", got.NPCBuyAt, due2)
	}
	if !got.DateTime.Equal(t0) {
		t.Fatalf("DateTime after accumulate = %v, want original %v", got.DateTime, t0)
	}

	// The due time can also move earlier: it is always replaced, never kept.
	call(1, due3, t0.Add(10*time.Minute))
	got, err = repo.FindByID(ctx, id)
	if err != nil {
		t.Fatalf("FindByID after second accumulate: %v", err)
	}
	if got.Amount != 8 || got.NPCBuyAt == nil || !got.NPCBuyAt.Equal(due3) {
		t.Fatalf("after second accumulate = amount %d NPCBuyAt %v, want 8 / %v", got.Amount, got.NPCBuyAt, due3)
	}
	if !got.DateTime.Equal(t0) {
		t.Fatalf("DateTime after second accumulate = %v, want original %v", got.DateTime, t0)
	}

	// The raw column really is stored (not just recomputed in mapping), and an
	// admin row added through repo.Add keeps npc_buy_at NULL.
	var row marketsqlite.Market
	if err := db.DB().First(&row, id).Error; err != nil {
		t.Fatalf("load raw row: %v", err)
	}
	if row.NPCBuyAt == nil || !row.NPCBuyAt.Equal(due3) {
		t.Fatalf("raw npc_buy_at = %v, want %v", row.NPCBuyAt, due3)
	}
	if err := repo.Add(ctx, marketdomain.Market{UserID: 0, MaterialID: 2, Amount: 1, DateTime: t0}); err != nil {
		t.Fatalf("Add admin row: %v", err)
	}
	var adminRow marketsqlite.Market
	if err := db.DB().Where("user_id IS NULL").First(&adminRow).Error; err != nil {
		t.Fatalf("load admin row: %v", err)
	}
	if adminRow.NPCBuyAt != nil {
		t.Fatalf("admin npc_buy_at = %v, want NULL", adminRow.NPCBuyAt)
	}
	adminDomain, err := repo.FindByID(ctx, adminRow.ID)
	if err != nil {
		t.Fatalf("FindByID admin: %v", err)
	}
	if adminDomain.NPCBuyAt != nil {
		t.Fatalf("FindByID admin NPCBuyAt = %v, want nil", adminDomain.NPCBuyAt)
	}
}

func TestFindDueForWorkshopBuy(t *testing.T) {
	repo, db := newMarketTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 8, 1, 12, 0, 0, 0, time.UTC)

	user := func(id uint) *uint { return &id }

	// Excluded rows: admin listing with a past due time, legacy user listing
	// with NULL npc_buy_at, and a user listing that is not due yet.
	insertMarketRow(t, db, marketsqlite.Market{UserID: nil, MaterialID: 1, Amount: 1, DateTime: now, NPCBuyAt: ptrMarketTime(now.Add(-time.Hour))})
	insertMarketRow(t, db, marketsqlite.Market{UserID: user(1), MaterialID: 2, Amount: 1, DateTime: now, NPCBuyAt: nil})
	insertMarketRow(t, db, marketsqlite.Market{UserID: user(1), MaterialID: 3, Amount: 1, DateTime: now, NPCBuyAt: ptrMarketTime(now.Add(time.Nanosecond))})

	// Due rows, inserted out of due order to prove ordering:
	//   late   : due 1 minute ago
	//   earlyA : due 1 hour ago (smaller id)
	//   earlyB : due 1 hour ago (larger id)
	//   edge   : due exactly at now (inclusive boundary)
	late := insertMarketRow(t, db, marketsqlite.Market{UserID: user(2), MaterialID: 4, Amount: 2, DateTime: now.Add(-2 * time.Minute), NPCBuyAt: ptrMarketTime(now.Add(-time.Minute))})
	earlyA := insertMarketRow(t, db, marketsqlite.Market{UserID: user(3), MaterialID: 5, Amount: 3, DateTime: now.Add(-3 * time.Hour), NPCBuyAt: ptrMarketTime(now.Add(-time.Hour))})
	earlyB := insertMarketRow(t, db, marketsqlite.Market{UserID: user(4), MaterialID: 6, Amount: 4, DateTime: now.Add(-3 * time.Hour), NPCBuyAt: ptrMarketTime(now.Add(-time.Hour))})
	edge := insertMarketRow(t, db, marketsqlite.Market{UserID: user(5), MaterialID: 7, Amount: 5, DateTime: now.Add(-time.Minute), NPCBuyAt: ptrMarketTime(now)})

	got, err := repo.FindDueForWorkshopBuy(ctx, now, 50)
	if err != nil {
		t.Fatalf("FindDueForWorkshopBuy: %v", err)
	}
	wantIDs := []uint{earlyA, earlyB, late, edge}
	if len(got) != len(wantIDs) {
		t.Fatalf("FindDueForWorkshopBuy returned %d rows, want %d: %+v", len(got), len(wantIDs), got)
	}
	for i, wantID := range wantIDs {
		if got[i].ID != wantID {
			t.Errorf("row %d ID = %d, want %d (order npc_buy_at ASC, id ASC)", i, got[i].ID, wantID)
		}
		if got[i].NPCBuyAt == nil {
			t.Errorf("row %d NPCBuyAt = nil, want mapped due time", i)
		}
		if got[i].UserID == 0 {
			t.Errorf("row %d UserID = 0, want a player listing", i)
		}
	}

	// Spot-check that every field is mapped for one due row.
	first := got[0]
	if first.UserID != 3 || first.MaterialID != 5 || first.Amount != 3 ||
		!first.DateTime.Equal(now.Add(-3*time.Hour)) || first.NPCBuyAt == nil ||
		!first.NPCBuyAt.Equal(now.Add(-time.Hour)) {
		t.Fatalf("mapped due row = %+v, want full user 3/material 5/amount 3 mapping", first)
	}

	// Ordering with equal due times uses id ASC: earlyA (inserted first) before earlyB.
	if got[0].ID != earlyA || got[1].ID != earlyB {
		t.Fatalf("equal-due order = [%d %d], want [%d %d] (id ASC)", got[0].ID, got[1].ID, earlyA, earlyB)
	}

	// Limit caps the batch in the same order.
	limited, err := repo.FindDueForWorkshopBuy(ctx, now, 2)
	if err != nil {
		t.Fatalf("FindDueForWorkshopBuy limit 2: %v", err)
	}
	if len(limited) != 2 || limited[0].ID != earlyA || limited[1].ID != earlyB {
		t.Fatalf("limit 2 rows = %+v, want [%d %d]", limited, earlyA, earlyB)
	}
	limited, err = repo.FindDueForWorkshopBuy(ctx, now, 1)
	if err != nil {
		t.Fatalf("FindDueForWorkshopBuy limit 1: %v", err)
	}
	if len(limited) != 1 || limited[0].ID != earlyA {
		t.Fatalf("limit 1 rows = %+v, want [%d]", limited, earlyA)
	}

	// Nothing due before the earliest due time / empty table: non-nil empty slice.
	before, err := repo.FindDueForWorkshopBuy(ctx, now.Add(-2*time.Hour), 10)
	if err != nil {
		t.Fatalf("FindDueForWorkshopBuy before earliest: %v", err)
	}
	if before == nil || len(before) != 0 {
		t.Fatalf("before earliest = %#v, want non-nil empty slice", before)
	}
	zeroLimit, err := repo.FindDueForWorkshopBuy(ctx, now, 0)
	if err != nil {
		t.Fatalf("FindDueForWorkshopBuy limit 0: %v", err)
	}
	if zeroLimit == nil || len(zeroLimit) != 0 {
		t.Fatalf("limit 0 = %#v, want non-nil empty slice", zeroLimit)
	}

	// Empty table still returns a non-nil, zero-length slice.
	if err := db.DB().Where("1 = 1").Delete(&marketsqlite.Market{}).Error; err != nil {
		t.Fatalf("clear market rows: %v", err)
	}
	empty, err := repo.FindDueForWorkshopBuy(ctx, now, 10)
	if err != nil {
		t.Fatalf("FindDueForWorkshopBuy empty table: %v", err)
	}
	if empty == nil || len(empty) != 0 {
		t.Fatalf("empty table = %#v, want non-nil empty slice", empty)
	}

	// Database errors map to Internal with no rows.
	if err := db.DB().Exec("DROP TABLE market").Error; err != nil {
		t.Fatalf("drop market table: %v", err)
	}
	failed, err := repo.FindDueForWorkshopBuy(ctx, now, 10)
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	if failed != nil {
		t.Fatalf("FindDueForWorkshopBuy on DB error returned %+v, want nil rows", failed)
	}
}
