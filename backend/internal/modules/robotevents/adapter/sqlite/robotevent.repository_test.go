package sqlite_test

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"
	"time"

	robotsqlite "chem-factory/internal/modules/robotevents/adapter/sqlite"
	robotdomain "chem-factory/internal/modules/robotevents/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"
)

// newRobotTestDB opens a fresh temp-file SQLite database and migrates only the
// RobotEvent model so the test is self-contained and never touches sqlite.db.
func newRobotTestDB(t *testing.T) (*robotsqlite.RobotEventRepo, *dbsqlite.Database) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "robot_events_test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("sqlite.New(%q): %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close: %v", err)
		}
	})
	if err := db.DB().AutoMigrate(&robotsqlite.RobotEvent{}); err != nil {
		t.Fatalf("AutoMigrate(RobotEvent): %v", err)
	}
	return robotsqlite.NewRobotEventRepo(db), db
}

func mustCreateEvent(t *testing.T, repo *robotsqlite.RobotEventRepo, e robotdomain.RobotEvent) {
	t.Helper()
	if err := repo.Create(context.Background(), e); err != nil {
		t.Fatalf("Create(%+v): %v", e, err)
	}
}

func requireRobotNotFound(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("expected robot event not found, got nil")
	}
	if got := apperr.KindOf(err); got != apperr.KindNotFound {
		t.Fatalf("KindOf(err) = %s, want %s (err=%v)", got, apperr.KindNotFound, err)
	}
	ae := apperr.From(err)
	if ae == nil {
		t.Fatal("apperr.From(err) = nil")
	}
	if ae.Name != lang.ErrorRobotEventNotFound || ae.Message != lang.MessageRobotEventNotFound {
		t.Fatalf("error = (%q, %q), want (%q, %q)", ae.Name, ae.Message, lang.ErrorRobotEventNotFound, lang.MessageRobotEventNotFound)
	}
	var target *apperr.Error
	if !errors.As(err, &target) || target == nil {
		t.Fatalf("errors.As(%v, *apperr.Error) failed", err)
	}
}

func eventIDs(events []robotdomain.RobotEvent) []uint {
	ids := make([]uint, len(events))
	for i, e := range events {
		ids[i] = e.ID
	}
	return ids
}

func equalIDs(got []uint, want ...uint) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range want {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func TestCreateAndListByUser(t *testing.T) {
	repo, db := newRobotTestDB(t)
	ctx := context.Background()

	base := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
	ackedAt := base.Add(42 * time.Minute)

	// Interleave users and ack states so ordering and filtering are both
	// exercised over non-contiguous ids.
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 1, MaterialID: 7, MarketID: 14, Amount: 2, Price: 155, CreatedAt: base,
	}) // id 1: user 1, unacked
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 2, MaterialID: 5, MarketID: 15, Amount: 1, Price: 40, CreatedAt: base.Add(time.Minute),
	}) // id 2: user 2, unacked
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 1, MaterialID: 3, MarketID: 16, Amount: 10, Price: 0, CreatedAt: base.Add(2 * time.Minute),
	}) // id 3: user 1, unacked (price 0 allowed)
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 1, MaterialID: 9, MarketID: 17, Amount: 4, Price: 80, CreatedAt: base.Add(3 * time.Minute),
		AcknowledgedAt: &ackedAt,
	}) // id 4: user 1, acked
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 1, MaterialID: 2, MarketID: 18, Amount: 6, Price: 12, CreatedAt: base.Add(4 * time.Minute),
	}) // id 5: user 1, unacked

	// Default: unacked only, id asc.
	unacked, err := repo.ListByUser(ctx, 1, false)
	if err != nil {
		t.Fatalf("ListByUser(1, false): %v", err)
	}
	if got := eventIDs(unacked); !equalIDs(got, 1, 3, 5) {
		t.Fatalf("ListByUser(1, false) ids = %v, want [1 3 5]", got)
	}

	// Field mapping of a fully populated row.
	first := unacked[0]
	if first.UserID != 1 || first.MaterialID != 7 || first.MarketID != 14 || first.Amount != 2 || first.Price != 155 {
		t.Fatalf("first event fields = %+v, want user 1 material 7 market 14 amount 2 price 155", first)
	}
	if !first.CreatedAt.Equal(base) {
		t.Fatalf("first.CreatedAt = %v, want %v", first.CreatedAt, base)
	}
	if first.AcknowledgedAt != nil {
		t.Fatalf("first.AcknowledgedAt = %v, want nil", first.AcknowledgedAt)
	}
	if unacked[1].Price != 0 || unacked[1].Amount != 10 {
		t.Fatalf("price-0 event = (%d, %d), want amount 10 price 0", unacked[1].Amount, unacked[1].Price)
	}

	// includeAcked: all of the user's events, id asc.
	all, err := repo.ListByUser(ctx, 1, true)
	if err != nil {
		t.Fatalf("ListByUser(1, true): %v", err)
	}
	if got := eventIDs(all); !equalIDs(got, 1, 3, 4, 5) {
		t.Fatalf("ListByUser(1, true) ids = %v, want [1 3 4 5]", got)
	}
	if all[2].AcknowledgedAt == nil || !all[2].AcknowledgedAt.Equal(ackedAt) {
		t.Fatalf("acked event AcknowledgedAt = %v, want %v", all[2].AcknowledgedAt, ackedAt)
	}
	if all[1].AcknowledgedAt != nil {
		t.Fatalf("unacked event AcknowledgedAt = %v, want nil", all[1].AcknowledgedAt)
	}

	// Other user sees only own events.
	other, err := repo.ListByUser(ctx, 2, false)
	if err != nil {
		t.Fatalf("ListByUser(2, false): %v", err)
	}
	if got := eventIDs(other); !equalIDs(got, 2) {
		t.Fatalf("ListByUser(2, false) ids = %v, want [2]", got)
	}

	// User without events: non-nil empty slice on both filters.
	for _, includeAcked := range []bool{false, true} {
		empty, err := repo.ListByUser(ctx, 99, includeAcked)
		if err != nil {
			t.Fatalf("ListByUser(99, %v): %v", includeAcked, err)
		}
		if empty == nil {
			t.Fatalf("ListByUser(99, %v) = nil, want non-nil empty slice", includeAcked)
		}
		if len(empty) != 0 {
			t.Fatalf("ListByUser(99, %v) len = %d, want 0", includeAcked, len(empty))
		}
	}

	// Listing is read-only: repeating it changes nothing.
	again, err := repo.ListByUser(ctx, 1, false)
	if err != nil {
		t.Fatalf("second ListByUser(1, false): %v", err)
	}
	if got := eventIDs(again); !equalIDs(got, 1, 3, 5) {
		t.Fatalf("second ListByUser(1, false) ids = %v, want [1 3 5]", got)
	}

	var stored int64
	if err := db.DB().Model(&robotsqlite.RobotEvent{}).Count(&stored).Error; err != nil {
		t.Fatalf("count rows: %v", err)
	}
	if stored != 5 {
		t.Fatalf("row count = %d, want 5 (no event deleted or duplicated)", stored)
	}
}

func TestAckOwnedFirstIdempotentIsolationAndMissing(t *testing.T) {
	repo, db := newRobotTestDB(t)
	ctx := context.Background()

	base := time.Date(2026, 12, 25, 11, 0, 0, 0, time.UTC)
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 1, MaterialID: 7, MarketID: 14, Amount: 2, Price: 155, CreatedAt: base,
	}) // id 1
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 1, MaterialID: 8, MarketID: 19, Amount: 1, Price: 20, CreatedAt: base,
	}) // id 2
	mustCreateEvent(t, repo, robotdomain.RobotEvent{
		UserID: 2, MaterialID: 9, MarketID: 20, Amount: 3, Price: 30, CreatedAt: base,
	}) // id 3 (other user's)

	firstAck := base.Add(5 * time.Second)
	secondAck := base.Add(50 * time.Second)

	// First ack: acknowledges at the given time.
	got, err := repo.AckOwned(ctx, 1, 1, firstAck)
	if err != nil {
		t.Fatalf("first AckOwned(1, 1): %v", err)
	}
	if !got.Equal(firstAck) {
		t.Fatalf("first AckOwned returned %v, want %v", got, firstAck)
	}
	stored := storedEvent(t, repo, 1, 1)
	if stored.AcknowledgedAt == nil || !stored.AcknowledgedAt.Equal(firstAck) {
		t.Fatalf("stored AcknowledgedAt = %v, want %v", stored.AcknowledgedAt, firstAck)
	}
	if !stored.CreatedAt.Equal(base) || stored.Amount != 2 || stored.Price != 155 || stored.MarketID != 14 || stored.MaterialID != 7 {
		t.Fatalf("ack changed other fields: %+v", stored)
	}

	// Second ack: idempotent, returns the stored timestamp, does not overwrite.
	got, err = repo.AckOwned(ctx, 1, 1, secondAck)
	if err != nil {
		t.Fatalf("second AckOwned(1, 1): %v", err)
	}
	if !got.Equal(firstAck) {
		t.Fatalf("second AckOwned returned %v, want stored %v", got, firstAck)
	}
	stored = storedEvent(t, repo, 1, 1)
	if stored.AcknowledgedAt == nil || !stored.AcknowledgedAt.Equal(firstAck) {
		t.Fatalf("stored AcknowledgedAt after second ack = %v, want %v", stored.AcknowledgedAt, firstAck)
	}

	// Acking another user's event: NotFound and the row stays untouched.
	requireRobotNotFound(t, func() error {
		_, err := repo.AckOwned(ctx, 3, 1, secondAck)
		return err
	}())
	otherRow := storedEvent(t, repo, 3, 2)
	if otherRow.AcknowledgedAt != nil {
		t.Fatalf("foreign event AcknowledgedAt = %v, want nil (row changed)", otherRow.AcknowledgedAt)
	}

	// Missing id: NotFound. Zero id: NotFound without touching any row.
	requireRobotNotFound(t, func() error {
		_, err := repo.AckOwned(ctx, 9999, 1, secondAck)
		return err
	}())
	requireRobotNotFound(t, func() error {
		_, err := repo.AckOwned(ctx, 0, 1, secondAck)
		return err
	}())

	// Row count unchanged after all failed acks.
	var count int64
	if err := db.DB().Model(&robotsqlite.RobotEvent{}).Count(&count).Error; err != nil {
		t.Fatalf("count rows: %v", err)
	}
	if count != 3 {
		t.Fatalf("row count = %d, want 3", count)
	}

	// Ack the second owned event: new timestamp.
	got, err = repo.AckOwned(ctx, 2, 1, secondAck)
	if err != nil {
		t.Fatalf("AckOwned(2, 1): %v", err)
	}
	if !got.Equal(secondAck) {
		t.Fatalf("AckOwned(2, 1) returned %v, want %v", got, secondAck)
	}

	// Unacked-only listing now excludes both acked owned events; includeAcked
	// exposes both persisted timestamps in id order.
	unacked, err := repo.ListByUser(ctx, 1, false)
	if err != nil {
		t.Fatalf("ListByUser(1, false): %v", err)
	}
	if unacked == nil || len(unacked) != 0 {
		t.Fatalf("ListByUser(1, false) = %v, want non-nil empty slice", unacked)
	}
	all, err := repo.ListByUser(ctx, 1, true)
	if err != nil {
		t.Fatalf("ListByUser(1, true): %v", err)
	}
	if got := eventIDs(all); !equalIDs(got, 1, 2) {
		t.Fatalf("ListByUser(1, true) ids = %v, want [1 2]", got)
	}
	if all[0].AcknowledgedAt == nil || !all[0].AcknowledgedAt.Equal(firstAck) {
		t.Fatalf("event 1 AcknowledgedAt = %v, want %v", all[0].AcknowledgedAt, firstAck)
	}
	if all[1].AcknowledgedAt == nil || !all[1].AcknowledgedAt.Equal(secondAck) {
		t.Fatalf("event 2 AcknowledgedAt = %v, want %v", all[1].AcknowledgedAt, secondAck)
	}

	// User 2's event is still unacked and listable.
	otherUnacked, err := repo.ListByUser(ctx, 2, false)
	if err != nil {
		t.Fatalf("ListByUser(2, false): %v", err)
	}
	if got := eventIDs(otherUnacked); !equalIDs(got, 3) {
		t.Fatalf("ListByUser(2, false) ids = %v, want [3]", got)
	}
}

// storedEvent reads one owned event back through the public listing API (with
// acknowledged rows included) so tests never rely on raw SQL for row state.
func storedEvent(t *testing.T, repo *robotsqlite.RobotEventRepo, id, userID uint) robotdomain.RobotEvent {
	t.Helper()
	events, err := repo.ListByUser(context.Background(), userID, true)
	if err != nil {
		t.Fatalf("ListByUser(%d, true): %v", userID, err)
	}
	for _, e := range events {
		if e.ID == id {
			return e
		}
	}
	t.Fatalf("event id %d for user %d not found in %v", id, userID, eventIDs(events))
	return robotdomain.RobotEvent{}
}

func TestRobotEventCheckConstraints(t *testing.T) {
	_, db := newRobotTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 12, 25, 12, 0, 0, 0, time.UTC)

	invalid := []struct {
		name string
		row  robotsqlite.RobotEvent
	}{
		{"amount zero", robotsqlite.RobotEvent{UserID: 1, MaterialID: 1, MarketID: 1, Amount: 0, Price: 10, CreatedAt: now}},
		{"amount negative", robotsqlite.RobotEvent{UserID: 1, MaterialID: 1, MarketID: 1, Amount: -1, Price: 10, CreatedAt: now}},
		{"price negative", robotsqlite.RobotEvent{UserID: 1, MaterialID: 1, MarketID: 1, Amount: 1, Price: -1, CreatedAt: now}},
	}
	for _, tc := range invalid {
		t.Run(tc.name, func(t *testing.T) {
			row := tc.row
			if err := db.DB().WithContext(ctx).Create(&row).Error; err == nil {
				t.Fatalf("Create(%s) succeeded, want CHECK constraint error", tc.name)
			}
		})
	}

	var count int64
	if err := db.DB().Model(&robotsqlite.RobotEvent{}).Count(&count).Error; err != nil {
		t.Fatalf("count rows after rejected inserts: %v", err)
	}
	if count != 0 {
		t.Fatalf("row count after rejected inserts = %d, want 0", count)
	}

	// Boundary values are accepted: amount 1 and price 0.
	valid := robotsqlite.RobotEvent{UserID: 1, MaterialID: 2, MarketID: 3, Amount: 1, Price: 0, CreatedAt: now}
	if err := db.DB().WithContext(ctx).Create(&valid).Error; err != nil {
		t.Fatalf("Create(boundary amount=1 price=0): %v", err)
	}
	if err := db.DB().Model(&robotsqlite.RobotEvent{}).Count(&count).Error; err != nil {
		t.Fatalf("count rows after valid insert: %v", err)
	}
	if count != 1 {
		t.Fatalf("row count after valid insert = %d, want 1", count)
	}

	// Table name is part of the schema contract.
	if got := (robotsqlite.RobotEvent{}).TableName(); got != "robot_events" {
		t.Fatalf("TableName() = %q, want %q", got, "robot_events")
	}
}

func TestRobotEventIndexUserAck(t *testing.T) {
	_, db := newRobotTestDB(t)
	ctx := context.Background()

	type indexListRow struct {
		Name   string `gorm:"column:name"`
		Unique int    `gorm:"column:unique"`
	}
	var indexes []indexListRow
	if err := db.DB().WithContext(ctx).Raw("PRAGMA index_list('robot_events')").Scan(&indexes).Error; err != nil {
		t.Fatalf("PRAGMA index_list: %v", err)
	}
	found := false
	for _, idx := range indexes {
		if idx.Name == "idx_robot_events_user_ack" {
			found = true
			if idx.Unique != 0 {
				t.Fatalf("idx_robot_events_user_ack unique = %d, want 0 (non-unique)", idx.Unique)
			}
		}
	}
	if !found {
		t.Fatalf("index idx_robot_events_user_ack not found in %+v", indexes)
	}

	type indexInfoRow struct {
		Seqno int    `gorm:"column:seqno"`
		Name  string `gorm:"column:name"`
	}
	var cols []indexInfoRow
	if err := db.DB().WithContext(ctx).Raw("PRAGMA index_info('idx_robot_events_user_ack')").Scan(&cols).Error; err != nil {
		t.Fatalf("PRAGMA index_info: %v", err)
	}
	if len(cols) != 2 {
		t.Fatalf("idx_robot_events_user_ack columns = %+v, want 2 columns (user_id, acknowledged_at)", cols)
	}
	if cols[0].Seqno != 0 || cols[0].Name != "user_id" || cols[1].Seqno != 1 || cols[1].Name != "acknowledged_at" {
		t.Fatalf("idx_robot_events_user_ack columns = %+v, want user_id (priority 1) then acknowledged_at (priority 2)", cols)
	}

	// The CHECK constraints are part of the created table definition.
	var createSQL string
	if err := db.DB().WithContext(ctx).Raw("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'robot_events'").Scan(&createSQL).Error; err != nil {
		t.Fatalf("read robot_events DDL: %v", err)
	}
	for _, needle := range []string{"amount >= 1", "price >= 0"} {
		if !strings.Contains(createSQL, needle) {
			t.Fatalf("robot_events DDL missing CHECK %q: %s", needle, createSQL)
		}
	}
}
