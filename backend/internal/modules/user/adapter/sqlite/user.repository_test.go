package sqlite_test

import (
	"context"
	"errors"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
	"time"

	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	mixersqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	usersqlite "chem-factory/internal/modules/user/adapter/sqlite"
	"chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"
	"gorm.io/gorm"
)

// newTestRepo creates a fresh file-backed SQLite database in a temp dir,
// migrates the tables the user repo touches (users plus the provisioning
// tables inventory_slots, market_slots and mixers), and closes the pool at
// test cleanup. The repo sqlite.db is never opened.
func newTestRepo(t *testing.T) (*usersqlite.UserRepo, *dbsqlite.Database) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "user-repo-test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("sqlite.New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close() error: %v", err)
		}
	})
	if err := db.DB().AutoMigrate(
		&usersqlite.User{},
		&inventorysqlite.InventorySlot{},
		&marketsqlite.MarketSlot{},
		&mixersqlite.Mixer{},
	); err != nil {
		t.Fatalf("AutoMigrate() error: %v", err)
	}
	return usersqlite.NewUserRepo(db), db
}

// requireProvisioningCounts asserts the total row counts of users and the
// three provisioning tables, independent of any user id.
func requireProvisioningCounts(t *testing.T, db *dbsqlite.Database, wantUsers, wantSlots, wantMarketSlots, wantMixers int64) {
	t.Helper()
	cases := []struct {
		name  string
		model any
		want  int64
	}{
		{"users", &usersqlite.User{}, wantUsers},
		{"inventory_slots", &inventorysqlite.InventorySlot{}, wantSlots},
		{"market_slots", &marketsqlite.MarketSlot{}, wantMarketSlots},
		{"mixers", &mixersqlite.Mixer{}, wantMixers},
	}
	for _, tc := range cases {
		var got int64
		if err := db.Extract(context.Background()).Model(tc.model).Count(&got).Error; err != nil {
			t.Fatalf("count %s error: %v", tc.name, err)
		}
		if got != tc.want {
			t.Errorf("%s row count = %d, want %d", tc.name, got, tc.want)
		}
	}
}

// requireProvisionedState asserts that userID owns exactly the rows created by
// Add: 10 empty slots 1..10 (capacity 10), market_slots total 10, and mixer
// slot 1 at tier 0 with no upgrade timestamp.
func requireProvisionedState(t *testing.T, db *dbsqlite.Database, userID uint) {
	t.Helper()
	ctx := context.Background()

	var slots []inventorysqlite.InventorySlot
	if err := db.Extract(ctx).Where("user_id = ?", userID).Order("slot_index ASC").Find(&slots).Error; err != nil {
		t.Fatalf("query slots for user %d error: %v", userID, err)
	}
	if len(slots) != gameconfig.InventoryBaseSlots {
		t.Errorf("slot count for user %d = %d, want %d", userID, len(slots), gameconfig.InventoryBaseSlots)
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 {
			t.Errorf("slot[%d].SlotIndex = %d, want %d (slots must be 1..10 with no gaps)", i, slot.SlotIndex, i+1)
		}
		if slot.Capacity != gameconfig.SlotBaseCapacity {
			t.Errorf("slot %d capacity = %d, want %d", slot.SlotIndex, slot.Capacity, gameconfig.SlotBaseCapacity)
		}
		if slot.MaterialID != nil {
			t.Errorf("slot %d material_id = %v, want nil (empty)", slot.SlotIndex, *slot.MaterialID)
		}
		if slot.Amount != 0 {
			t.Errorf("slot %d amount = %d, want 0 (empty)", slot.SlotIndex, slot.Amount)
		}
		if slot.DateTime.IsZero() {
			t.Errorf("slot %d date_time is zero, want provisioning time", slot.SlotIndex)
		}
		if i > 0 && !slot.DateTime.Equal(slots[0].DateTime) {
			t.Errorf("slot %d date_time = %v, want same provisioning time as slot 1 (%v)", slot.SlotIndex, slot.DateTime, slots[0].DateTime)
		}
	}

	var marketSlot marketsqlite.MarketSlot
	if err := db.Extract(ctx).Where("user_id = ?", userID).Take(&marketSlot).Error; err != nil {
		t.Fatalf("query market_slots for user %d error: %v", userID, err)
	}
	if marketSlot.Total != gameconfig.MarketBaseSlots {
		t.Errorf("market_slots.total for user %d = %d, want %d", userID, marketSlot.Total, gameconfig.MarketBaseSlots)
	}

	var mixers []mixersqlite.Mixer
	if err := db.Extract(ctx).Where("user_id = ?", userID).Find(&mixers).Error; err != nil {
		t.Fatalf("query mixers for user %d error: %v", userID, err)
	}
	if len(mixers) != 1 {
		t.Fatalf("mixer count for user %d = %d, want 1", userID, len(mixers))
	}
	mixer := mixers[0]
	if mixer.SlotIndex != 1 {
		t.Errorf("mixer slot_index = %d, want 1", mixer.SlotIndex)
	}
	if mixer.Tier != 0 {
		t.Errorf("mixer tier = %d, want 0", mixer.Tier)
	}
	if mixer.CreatedAt.IsZero() {
		t.Error("mixer created_at is zero, want provisioning time")
	}
	if mixer.UpgradedAt != nil {
		t.Errorf("mixer upgraded_at = %v, want nil", *mixer.UpgradedAt)
	}
}

// seedUser inserts a users row directly so the test owns the generated ID.
func seedUser(t *testing.T, db *dbsqlite.Database, username, password string, balance, xp, level int) domain.User {
	t.Helper()
	row := usersqlite.User{
		Username: username,
		Password: password,
		Balance:  balance,
		XP:       xp,
		Level:    level,
	}
	if err := db.Extract(context.Background()).Create(&row).Error; err != nil {
		t.Fatalf("seed user %q error: %v", username, err)
	}
	return domain.User{
		ID:       row.ID,
		Username: row.Username,
		Password: row.Password,
		Balance:  row.Balance,
		XP:       row.XP,
		Level:    row.Level,
	}
}

// requireAppErr asserts err is an *apperr.Error with the expected kind, name
// and (when non-empty) message, using the public apperr helpers.
func requireAppErr(t *testing.T, err error, wantKind apperr.Kind, wantName, wantMessage string) *apperr.Error {
	t.Helper()
	if err == nil {
		t.Fatalf("error = nil, want kind=%s name=%q", wantKind, wantName)
	}
	ae := apperr.From(err)
	if ae == nil {
		t.Fatalf("apperr.From(%v) = nil, want *apperr.Error", err)
	}
	if got := apperr.KindOf(err); got != wantKind {
		t.Errorf("kind = %s, want %s (err = %v)", got, wantKind, err)
	}
	if ae.Name != wantName {
		t.Errorf("name = %q, want %q (err = %v)", ae.Name, wantName, err)
	}
	if wantMessage != "" && ae.Message != wantMessage {
		t.Errorf("message = %q, want %q", ae.Message, wantMessage)
	}
	return ae
}

func TestUserRepoFindByID(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	alice := seedUser(t, db, "alice", "hash-alice", 250, 30, 2)

	got, err := repo.FindByID(ctx, alice.ID)
	if err != nil {
		t.Fatalf("FindByID(%d) error: %v", alice.ID, err)
	}
	if !reflect.DeepEqual(got, alice) {
		t.Fatalf("FindByID(%d) = %+v, want %+v", alice.ID, got, alice)
	}

	_, err = repo.FindByID(ctx, alice.ID+999)
	ae := requireAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Errorf("FindByID missing cause = %v, want errors.Is(gorm.ErrRecordNotFound)", ae.Cause)
	}

	_, err = repo.FindByID(ctx, 0)
	requireAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)
}

func TestUserRepoFindUsernameByID(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	alice := seedUser(t, db, "alice", "hash-alice", 100, 0, 1)

	got, err := repo.FindUsernameByID(ctx, alice.ID)
	if err != nil {
		t.Fatalf("FindUsernameByID(%d) error: %v", alice.ID, err)
	}
	if got != "alice" {
		t.Fatalf("FindUsernameByID(%d) = %q, want %q", alice.ID, got, "alice")
	}

	got, err = repo.FindUsernameByID(ctx, alice.ID+999)
	if got != "" {
		t.Errorf("FindUsernameByID(missing) = %q, want empty", got)
	}
	requireAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)
}

func TestUserRepoFindCredentialsByUsername(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	alice := seedUser(t, db, "alice", "$2a$10$hash-alice", 500, 0, 1)

	id, hash, err := repo.FindCredentialsByUsername(ctx, "alice")
	if err != nil {
		t.Fatalf("FindCredentialsByUsername(alice) error: %v", err)
	}
	if id != alice.ID {
		t.Errorf("id = %d, want %d", id, alice.ID)
	}
	if hash != "$2a$10$hash-alice" {
		t.Errorf("passwordHash = %q, want %q", hash, "$2a$10$hash-alice")
	}

	id, hash, err = repo.FindCredentialsByUsername(ctx, "nobody")
	if id != 0 {
		t.Errorf("id on missing user = %d, want 0", id)
	}
	if hash != "" {
		t.Errorf("passwordHash on missing user = %q, want empty", hash)
	}
	requireAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Errorf("FindCredentialsByUsername missing cause = %v, want errors.Is(gorm.ErrRecordNotFound)", err)
	}
}

func TestUserRepoAdd(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	bob := domain.User{Username: "bob", Password: "hashed-pw", Balance: 500, XP: 0, Level: 1}
	if err := repo.Add(ctx, bob); err != nil {
		t.Fatalf("Add(bob) error: %v", err)
	}

	var stored usersqlite.User
	if err := db.Extract(ctx).Where("username = ?", "bob").First(&stored).Error; err != nil {
		t.Fatalf("query stored bob error: %v", err)
	}
	if stored.ID == 0 {
		t.Error("stored bob ID = 0, want generated ID")
	}
	if stored.Username != bob.Username || stored.Password != bob.Password ||
		stored.Balance != bob.Balance || stored.XP != bob.XP || stored.Level != bob.Level {
		t.Errorf("stored bob = %+v, want fields %+v", stored, bob)
	}

	requireProvisionedState(t, db, stored.ID)
	requireProvisioningCounts(t, db, 1, 10, 1, 1)

	// Same username again must map the translated unique error to Forbidden
	// and must not provision any rows.
	err := repo.Add(ctx, domain.User{Username: "bob", Password: "other-pw", Balance: 0, Level: 1})
	ae := requireAppErr(t, err, apperr.KindForbidden, lang.ErrorUserAlreadyExists, lang.MessageUserAlreadyExists)
	if ae.Cause == nil {
		t.Errorf("Add duplicate cause = nil, want the translated gorm error")
	}
	if !errors.Is(err, gorm.ErrDuplicatedKey) {
		t.Errorf("Add duplicate error chain = %v, want errors.Is(gorm.ErrDuplicatedKey)", err)
	}

	var count int64
	if err := db.Extract(ctx).Model(&usersqlite.User{}).Where("username = ?", "bob").Count(&count).Error; err != nil {
		t.Fatalf("count bob error: %v", err)
	}
	if count != 1 {
		t.Errorf("bob row count = %d, want 1 after rejected duplicate", count)
	}
	requireProvisioningCounts(t, db, 1, 10, 1, 1)
	requireProvisionedState(t, db, stored.ID)
}

// TestUserRepoAddRollsBackOnProvisioningFailure forces each provisioning
// insert to fail with a SQLite trigger and verifies the user row is rolled
// back together with every row inserted before the failure.
func TestUserRepoAddRollsBackOnProvisioningFailure(t *testing.T) {
	ctx := context.Background()

	for _, target := range []string{"inventory_slots", "market_slots", "mixers"} {
		target := target
		t.Run("failure inserting "+target, func(t *testing.T) {
			repo, db := newTestRepo(t)
			trigger := "fail_" + target
			err := db.Extract(ctx).Exec(
				"CREATE TRIGGER " + trigger + " BEFORE INSERT ON " + target +
					" BEGIN SELECT RAISE(ABORT, 'forced provisioning failure'); END",
			).Error
			if err != nil {
				t.Fatalf("create trigger error: %v", err)
			}

			err = repo.Add(ctx, domain.User{Username: "bob", Password: "hashed-pw", Balance: 500, Level: 1})
			requireAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)

			requireProvisioningCounts(t, db, 0, 0, 0, 0)

			// The username must be free again: once the failure is removed the
			// same username can be registered and provisioned normally.
			if err := db.Extract(ctx).Exec("DROP TRIGGER " + trigger).Error; err != nil {
				t.Fatalf("drop trigger error: %v", err)
			}
			if err := repo.Add(ctx, domain.User{Username: "bob", Password: "hashed-pw", Balance: 500, Level: 1}); err != nil {
				t.Fatalf("Add(bob) after removing failure error: %v", err)
			}
			requireProvisioningCounts(t, db, 1, 10, 1, 1)
		})
	}
}

// TestUserRepoAddInsideAmbientTx verifies Add joins an existing transaction
// instead of nesting (the pool of one connection would deadlock) and that its
// rows follow the ambient transaction's commit or rollback.
func TestUserRepoAddInsideAmbientTx(t *testing.T) {
	t.Run("rollback removes user and provisioning", func(t *testing.T) {
		repo, db := newTestRepo(t)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		sentinel := errors.New("abort ambient tx")
		err := db.WithTx(ctx, func(txCtx context.Context) error {
			if !dbsqlite.IsTx(txCtx) {
				return errors.New("callback context is not marked as a transaction")
			}
			if err := repo.Add(txCtx, domain.User{Username: "bob", Password: "pw", Balance: 500, Level: 1}); err != nil {
				return err
			}
			// Rows are visible inside the ambient tx before it is rolled back.
			var users int64
			if err := db.Extract(txCtx).Model(&usersqlite.User{}).Where("username = ?", "bob").Count(&users).Error; err != nil {
				return err
			}
			if users != 1 {
				t.Errorf("users inside ambient tx = %d, want 1", users)
			}
			return sentinel
		})
		if !errors.Is(err, sentinel) {
			t.Fatalf("WithTx error = %v, want sentinel %v", err, sentinel)
		}
		requireProvisioningCounts(t, db, 0, 0, 0, 0)
	})

	t.Run("commit keeps user and provisioning", func(t *testing.T) {
		repo, db := newTestRepo(t)
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()

		err := db.WithTx(ctx, func(txCtx context.Context) error {
			if !dbsqlite.IsTx(txCtx) {
				return errors.New("callback context is not marked as a transaction")
			}
			return repo.Add(txCtx, domain.User{Username: "bob", Password: "pw", Balance: 500, Level: 1})
		})
		if err != nil {
			t.Fatalf("WithTx(Add) error: %v", err)
		}
		requireProvisioningCounts(t, db, 1, 10, 1, 1)

		var stored usersqlite.User
		if err := db.Extract(ctx).Where("username = ?", "bob").First(&stored).Error; err != nil {
			t.Fatalf("query stored bob error: %v", err)
		}
		requireProvisionedState(t, db, stored.ID)
	})
}

// TestUserRepoAddConcurrentSameUsername races several registrations of the
// same username behind a barrier: exactly one must win and own exactly one
// full set of provisioned rows; the losers get Forbidden.
func TestUserRepoAddConcurrentSameUsername(t *testing.T) {
	repo, db := newTestRepo(t)
	ctx := context.Background()

	const goroutines = 5
	start := make(chan struct{})
	results := make(chan error, goroutines)
	var wg sync.WaitGroup
	for i := 0; i < goroutines; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-start
			results <- repo.Add(ctx, domain.User{Username: "racer", Password: "hashed-pw", Balance: 500, Level: 1})
		}()
	}
	close(start)
	wg.Wait()
	close(results)

	var success, forbidden, unexpected int
	for err := range results {
		if err == nil {
			success++
			continue
		}
		ae := apperr.From(err)
		if ae != nil && apperr.KindOf(err) == apperr.KindForbidden &&
			ae.Name == lang.ErrorUserAlreadyExists && ae.Message == lang.MessageUserAlreadyExists {
			forbidden++
			continue
		}
		unexpected++
		t.Errorf("concurrent Add error = %v, want Forbidden %q", err, lang.ErrorUserAlreadyExists)
	}
	if success != 1 || forbidden != goroutines-1 || unexpected != 0 {
		t.Fatalf("concurrent Add outcomes: success=%d forbidden=%d unexpected=%d, want 1/%d/0",
			success, forbidden, unexpected, goroutines-1)
	}

	requireProvisioningCounts(t, db, 1, 10, 1, 1)

	var winner usersqlite.User
	if err := db.Extract(ctx).Where("username = ?", "racer").First(&winner).Error; err != nil {
		t.Fatalf("query winner error: %v", err)
	}
	requireProvisionedState(t, db, winner.ID)
}

func TestUserRepoDebitBalance(t *testing.T) {
	ctx := context.Background()

	cases := []struct {
		name        string
		start       int
		debit       int
		wantBalance int
		wantKind    apperr.Kind // KindInternal is the zero value; ignored when wantErr == false
		wantErr     bool
		wantName    string
	}{
		{name: "enough", start: 100, debit: 30, wantBalance: 70},
		{name: "exact", start: 50, debit: 50, wantBalance: 0},
		{name: "zero cost with positive balance", start: 25, debit: 0, wantBalance: 25},
		{name: "zero cost with zero balance", start: 0, debit: 0, wantBalance: 0},
		{
			name: "insufficient", start: 10, debit: 11, wantBalance: 10, wantErr: true,
			wantKind: apperr.KindConflict, wantName: lang.ErrorInsufficientBalance,
		},
		{
			name: "insufficient by one on zero balance", start: 0, debit: 1, wantBalance: 0, wantErr: true,
			wantKind: apperr.KindConflict, wantName: lang.ErrorInsufficientBalance,
		},
	}

	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			repo, db := newTestRepo(t)
			alice := seedUser(t, db, "alice", "hash", tc.start, 0, 1)

			err := repo.DebitBalance(ctx, alice.ID, tc.debit)
			if tc.wantErr {
				ae := requireAppErr(t, err, tc.wantKind, tc.wantName, lang.MessageInsufficientBalance)
				if ae.Cause != nil {
					t.Errorf("Conflict cause = %v, want nil", ae.Cause)
				}
			} else if err != nil {
				t.Fatalf("DebitBalance(%d) error: %v", tc.debit, err)
			}

			got, findErr := repo.FindByID(ctx, alice.ID)
			if findErr != nil {
				t.Fatalf("FindByID after debit error: %v", findErr)
			}
			if got.Balance != tc.wantBalance {
				t.Errorf("balance after debit(%d) = %d, want %d", tc.debit, got.Balance, tc.wantBalance)
			}
			if got.Balance < 0 {
				t.Errorf("balance = %d, must never be negative", got.Balance)
			}
		})
	}

	t.Run("unknown user", func(t *testing.T) {
		repo, _ := newTestRepo(t)
		err := repo.DebitBalance(ctx, 999999, 5)
		requireAppErr(t, err, apperr.KindConflict, lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
	})

	t.Run("negative amount is rejected without crediting", func(t *testing.T) {
		repo, db := newTestRepo(t)
		alice := seedUser(t, db, "alice", "hash", 100, 0, 1)

		err := repo.DebitBalance(ctx, alice.ID, -50)
		requireAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)

		got, findErr := repo.FindByID(ctx, alice.ID)
		if findErr != nil {
			t.Fatalf("FindByID error: %v", findErr)
		}
		if got.Balance != 100 {
			t.Errorf("balance after negative debit = %d, want unchanged 100", got.Balance)
		}
	})
}

func TestUserRepoCreditBalance(t *testing.T) {
	ctx := context.Background()

	t.Run("increases balance", func(t *testing.T) {
		repo, db := newTestRepo(t)
		alice := seedUser(t, db, "alice", "hash", 100, 0, 1)

		if err := repo.CreditBalance(ctx, alice.ID, 25); err != nil {
			t.Fatalf("CreditBalance(25) error: %v", err)
		}
		got, err := repo.FindByID(ctx, alice.ID)
		if err != nil {
			t.Fatalf("FindByID error: %v", err)
		}
		if got.Balance != 125 {
			t.Errorf("balance after credit(25) = %d, want 125", got.Balance)
		}

		if err := repo.CreditBalance(ctx, alice.ID, 0); err != nil {
			t.Fatalf("CreditBalance(0) error: %v", err)
		}
		got, err = repo.FindByID(ctx, alice.ID)
		if err != nil {
			t.Fatalf("FindByID after zero credit error: %v", err)
		}
		if got.Balance != 125 {
			t.Errorf("balance after credit(0) = %d, want unchanged 125", got.Balance)
		}
	})

	t.Run("unknown user is not found", func(t *testing.T) {
		repo, _ := newTestRepo(t)

		err := repo.CreditBalance(ctx, 999999, 5)
		requireAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)

		err = repo.CreditBalance(ctx, 999999, 0)
		requireAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)
	})

	t.Run("negative amount is rejected without debiting", func(t *testing.T) {
		repo, db := newTestRepo(t)
		alice := seedUser(t, db, "alice", "hash", 100, 0, 1)

		err := repo.CreditBalance(ctx, alice.ID, -25)
		requireAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)

		got, findErr := repo.FindByID(ctx, alice.ID)
		if findErr != nil {
			t.Fatalf("FindByID error: %v", findErr)
		}
		if got.Balance != 100 {
			t.Errorf("balance after negative credit = %d, want unchanged 100", got.Balance)
		}
	})
}

func TestUserRepoUpdateLevelXPByID(t *testing.T) {
	ctx := context.Background()

	t.Run("updates only level and xp", func(t *testing.T) {
		repo, db := newTestRepo(t)
		alice := seedUser(t, db, "alice", "hash-alice", 100, 0, 1)

		update := alice
		update.XP = 1234
		update.Level = 2
		// Other fields must be ignored: the method writes level and xp only.
		update.Username = "mallory"
		update.Password = "overwritten"
		update.Balance = 999999

		if err := repo.UpdateLevelXPByID(ctx, update); err != nil {
			t.Fatalf("UpdateLevelXPByID error: %v", err)
		}

		want := alice
		want.XP = 1234
		want.Level = 2
		got, err := repo.FindByID(ctx, alice.ID)
		if err != nil {
			t.Fatalf("FindByID error: %v", err)
		}
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("user after UpdateLevelXPByID = %+v, want %+v", got, want)
		}

		// Writing identical level/xp values still matches the row.
		if err := repo.UpdateLevelXPByID(ctx, want); err != nil {
			t.Fatalf("UpdateLevelXPByID(same values) error: %v", err)
		}
	})

	t.Run("unknown user is not found", func(t *testing.T) {
		repo, db := newTestRepo(t)
		alice := seedUser(t, db, "alice", "hash-alice", 100, 0, 1)

		err := repo.UpdateLevelXPByID(ctx, domain.User{ID: alice.ID + 999, Level: 2, XP: 10})
		requireAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)

		got, findErr := repo.FindByID(ctx, alice.ID)
		if findErr != nil {
			t.Fatalf("FindByID error: %v", findErr)
		}
		if !reflect.DeepEqual(got, alice) {
			t.Errorf("alice changed after unknown UpdateLevelXPByID: got %+v, want %+v", got, alice)
		}
	})
}
