package usecase

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"chem-factory/internal/modules/inventory/core/port"
	"chem-factory/internal/modules/inventory/domain"
	materialdomain "chem-factory/internal/modules/material/domain"
	userdomain "chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
)

const testUserID uint = 7

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

type fakeSlotRepo struct {
	slots   []domain.Slot
	calls   *[]string
	listErr error
	findErr error
	// findErrOnCall > 0 makes findErr fire only on that 1-based FindSlotByIndex call.
	findErrOnCall int
	findCalls     int
	countErr      error
	appendErr     error
	upgradeErr    error
	appendCalls   int
	upgradeCalls  int
	lastAppendN   int
}

func (r *fakeSlotRepo) record(name string) {
	if r.calls != nil {
		*r.calls = append(*r.calls, name)
	}
}

func (r *fakeSlotRepo) ListSlots(_ context.Context, userID uint) ([]domain.Slot, error) {
	r.record("slot.ListSlots")
	if r.listErr != nil {
		return nil, r.listErr
	}
	out := make([]domain.Slot, 0, len(r.slots))
	for _, s := range r.slots {
		if s.UserID == userID {
			out = append(out, s)
		}
	}
	return out, nil
}

func (r *fakeSlotRepo) FindSlotByIndex(_ context.Context, userID uint, slotIndex int) (domain.Slot, error) {
	r.record("slot.FindSlotByIndex")
	r.findCalls++
	if r.findErr != nil && (r.findErrOnCall == 0 || r.findCalls == r.findErrOnCall) {
		return domain.Slot{}, r.findErr
	}
	for _, s := range r.slots {
		if s.UserID == userID && s.SlotIndex == slotIndex {
			return s, nil
		}
	}
	return domain.Slot{}, apperr.NotFound(lang.ErrorSlotNotFound, lang.MessageSlotNotFound)
}

func (r *fakeSlotRepo) AddToSlots(_ context.Context, _, _ uint, _ int, _ time.Time) error {
	r.record("slot.AddToSlots")
	return nil
}

func (r *fakeSlotRepo) ConsumeFromSlots(_ context.Context, _, _ uint, _ int) error {
	r.record("slot.ConsumeFromSlots")
	return nil
}

func (r *fakeSlotRepo) CountSlots(_ context.Context, userID uint) (int, error) {
	r.record("slot.CountSlots")
	if r.countErr != nil {
		return 0, r.countErr
	}
	n := 0
	for _, s := range r.slots {
		if s.UserID == userID {
			n++
		}
	}
	return n, nil
}

func (r *fakeSlotRepo) AppendShelf(_ context.Context, userID uint, count int, now time.Time) error {
	r.record("slot.AppendShelf")
	r.appendCalls++
	r.lastAppendN = count
	if r.appendErr != nil {
		return r.appendErr
	}
	n := len(r.slots)
	for i := 1; i <= count; i++ {
		r.slots = append(r.slots, domain.Slot{
			ID:        uint(1000 + n + i),
			UserID:    userID,
			SlotIndex: n + i,
			Capacity:  gameconfig.SlotBaseCapacity,
			DateTime:  now,
		})
	}
	return nil
}

func (r *fakeSlotRepo) UpgradeSlot(_ context.Context, userID uint, slotIndex int) error {
	r.record("slot.UpgradeSlot")
	r.upgradeCalls++
	if r.upgradeErr != nil {
		return r.upgradeErr
	}
	for i := range r.slots {
		s := &r.slots[i]
		if s.UserID == userID && s.SlotIndex == slotIndex {
			if s.Capacity == gameconfig.SlotUpgradedCapacity {
				return apperr.Conflict(lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded)
			}
			s.Capacity = gameconfig.SlotUpgradedCapacity
			return nil
		}
	}
	return apperr.NotFound(lang.ErrorSlotNotFound, lang.MessageSlotNotFound)
}

func (r *fakeSlotRepo) ProvisionSlots(_ context.Context, _ uint, _ []int, _ int, _ time.Time) error {
	r.record("slot.ProvisionSlots")
	return nil
}

type fakeUserRepo struct {
	user        userdomain.User
	calls       *[]string
	findErr     error
	debitErr    error
	findCalls   int
	debitCalls  int
	lastDebited int
}

func (r *fakeUserRepo) record(name string) {
	if r.calls != nil {
		*r.calls = append(*r.calls, name)
	}
}

func (r *fakeUserRepo) FindByID(_ context.Context, id uint) (userdomain.User, error) {
	r.record("user.FindByID")
	r.findCalls++
	if r.findErr != nil {
		return userdomain.User{}, r.findErr
	}
	if r.user.ID != id {
		return userdomain.User{}, apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound)
	}
	return r.user, nil
}

func (r *fakeUserRepo) DebitBalance(_ context.Context, id uint, amount int) error {
	r.record("user.DebitBalance")
	r.debitCalls++
	r.lastDebited = amount
	if r.debitErr != nil {
		return r.debitErr
	}
	if r.user.ID != id || r.user.Balance < amount {
		return apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
	}
	r.user.Balance -= amount
	return nil
}

type fakeMaterialRepo struct {
	materials map[uint]materialdomain.Material
	calls     *[]string
	err       error
	findCalls map[uint]int
}

func (r *fakeMaterialRepo) FindByID(_ context.Context, id uint) (materialdomain.Material, error) {
	if r.calls != nil {
		*r.calls = append(*r.calls, "material.FindByID")
	}
	if r.findCalls == nil {
		r.findCalls = make(map[uint]int)
	}
	r.findCalls[id]++
	if r.err != nil {
		return materialdomain.Material{}, r.err
	}
	if m, ok := r.materials[id]; ok {
		return m, nil
	}
	return materialdomain.Material{}, apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
}

type fakeFavoriteRepo struct {
	favorites map[uint]bool
	calls     *[]string
	err       error
}

func (r *fakeFavoriteRepo) FindFavoriteIDs(_ context.Context, _ uint) (map[uint]bool, error) {
	if r.calls != nil {
		*r.calls = append(*r.calls, "favorite.FindFavoriteIDs")
	}
	if r.err != nil {
		return nil, r.err
	}
	if r.favorites == nil {
		return map[uint]bool{}, nil
	}
	return r.favorites, nil
}

// fakeTx runs the callback and restores the in-memory fakes (slots, balance)
// when it fails, modelling transaction rollback at the usecase level.
type fakeTx struct {
	slots       *fakeSlotRepo
	users       *fakeUserRepo
	calls       *[]string
	beginCalls  int
	commitCalls int
	rollbacks   int
}

func (t *fakeTx) WithTx(ctx context.Context, fn func(context.Context) error) error {
	t.beginCalls++
	if t.calls != nil {
		*t.calls = append(*t.calls, "tx.begin")
	}
	snapSlots := append([]domain.Slot(nil), t.slots.slots...)
	snapUpgradeCalls := t.slots.upgradeCalls
	snapAppendCalls := t.slots.appendCalls
	snapBalance := t.users.user.Balance

	if err := fn(ctx); err != nil {
		t.slots.slots = snapSlots
		t.slots.upgradeCalls = snapUpgradeCalls
		t.slots.appendCalls = snapAppendCalls
		t.users.user.Balance = snapBalance
		t.rollbacks++
		if t.calls != nil {
			*t.calls = append(*t.calls, "tx.rollback")
		}
		return err
	}
	t.commitCalls++
	if t.calls != nil {
		*t.calls = append(*t.calls, "tx.commit")
	}
	return nil
}

// ---------------------------------------------------------------------------
// Fixture helpers
// ---------------------------------------------------------------------------

type fixture struct {
	ctx       context.Context
	slots     *fakeSlotRepo
	users     *fakeUserRepo
	materials *fakeMaterialRepo
	favorites *fakeFavoriteRepo
	tx        *fakeTx
	usecase   *inventoryUsecase
	calls     *[]string
}

func newFixture() *fixture {
	calls := &[]string{}
	f := &fixture{ctx: context.Background(), calls: calls}
	f.slots = &fakeSlotRepo{calls: calls}
	f.users = &fakeUserRepo{
		calls: calls,
		user:  userdomain.User{ID: testUserID, Username: "tester", Balance: 500},
	}
	f.materials = &fakeMaterialRepo{
		calls:     calls,
		materials: make(map[uint]materialdomain.Material),
		findCalls: make(map[uint]int),
	}
	f.favorites = &fakeFavoriteRepo{calls: calls, favorites: make(map[uint]bool)}
	f.tx = &fakeTx{slots: f.slots, users: f.users, calls: calls}
	f.usecase = NewInventoryUsecase(f.slots, f.users, f.materials, f.favorites, f.tx)
	return f
}

var _ port.InventoryService = (*inventoryUsecase)(nil)

func uintPtr(v uint) *uint { return &v }

func testLogo(fill string) pkgdto.LogoGrid {
	var g pkgdto.LogoGrid
	for r := 0; r < 10; r++ {
		for c := 0; c < 10; c++ {
			g[r][c] = fill
		}
	}
	return g
}

func emptySlots(at time.Time) []domain.Slot {
	slots := make([]domain.Slot, 0, gameconfig.InventoryBaseSlots)
	for i := 1; i <= gameconfig.InventoryBaseSlots; i++ {
		slots = append(slots, domain.Slot{
			ID:        uint(i),
			UserID:    testUserID,
			SlotIndex: i,
			Capacity:  gameconfig.SlotBaseCapacity,
			DateTime:  at.Add(time.Duration(i) * time.Second),
		})
	}
	return slots
}

func makeEmptySlots(count int, at time.Time) []domain.Slot {
	slots := make([]domain.Slot, 0, count)
	for i := 1; i <= count; i++ {
		slots = append(slots, domain.Slot{
			ID:        uint(i),
			UserID:    testUserID,
			SlotIndex: i,
			Capacity:  gameconfig.SlotBaseCapacity,
			DateTime:  at.Add(time.Duration(i) * time.Second),
		})
	}
	return slots
}

func assertAppErr(t *testing.T, err error, kind apperr.Kind, name, message string) {
	t.Helper()
	if err == nil {
		t.Fatalf("error = nil, want kind=%v name=%q", kind, name)
	}
	if got := apperr.KindOf(err); got != kind {
		t.Fatalf("apperr.KindOf(%v) = %v, want %v", err, got, kind)
	}
	ae := apperr.From(err)
	if ae == nil {
		t.Fatalf("apperr.From(%v) = nil", err)
	}
	if ae.Name != name {
		t.Errorf("Name = %q, want %q", ae.Name, name)
	}
	if ae.Message != message {
		t.Errorf("Message = %q, want %q", ae.Message, message)
	}
}

func assertInternal(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
}

func assertJSONKeys(t *testing.T, raw []byte, label string, want ...string) {
	t.Helper()
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("%s: decode JSON: %v (raw=%s)", label, err, raw)
	}
	got := make([]string, 0, len(obj))
	for k := range obj {
		got = append(got, k)
	}
	sort.Strings(got)
	wantSorted := append([]string(nil), want...)
	sort.Strings(wantSorted)
	if !reflect.DeepEqual(got, wantSorted) {
		t.Errorf("%s keys = %v, want %v", label, got, wantSorted)
	}
}

func assertCalls(t *testing.T, got *[]string, want ...string) {
	t.Helper()
	if !reflect.DeepEqual(*got, want) {
		t.Errorf("calls = %v, want %v", *got, want)
	}
}

var (
	exportTopKeys = []string{
		"slots", "slots_total", "slots_used", "shelves_owned",
		"next_shelf_cost", "slot_upgrade_cost", "balance", "inventory_list",
	}
	slotItemKeys = []string{
		"slot_index", "capacity", "material_id", "material_name", "amount",
		"material_type", "material_logo", "favorite", "sold_count", "material_price",
		"date_time", "is_legacy_overfull",
	}
	inventoryItemKeys = []string{
		"id", "user_id", "material_id", "material_name", "amount",
		"material_type", "material_logo", "favorite", "sold_count", "material_price", "date_time",
	}
	buyShelfKeys = []string{
		"message", "slots_added", "slots_total", "shelves_owned",
		"cost", "balance", "next_shelf_cost",
	}
	upgradeTopKeys = []string{"message", "slot", "cost", "balance"}
)

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

func TestExportEmptyUser(t *testing.T) {
	f := newFixture()
	at := time.Date(2026, 12, 21, 10, 0, 0, 0, time.UTC)
	f.slots.slots = emptySlots(at)
	f.users.user.Balance = 370

	resp, err := f.usecase.Export(f.ctx, testUserID)
	if err != nil {
		t.Fatalf("Export error: %v", err)
	}

	if resp.Slots == nil {
		t.Fatal("Slots = nil, want non-nil empty list of 10")
	}
	if len(resp.Slots) != 10 || resp.SlotsTotal != 10 {
		t.Fatalf("slots len/total = %d/%d, want 10/10", len(resp.Slots), resp.SlotsTotal)
	}
	if resp.SlotsUsed != 0 || resp.ShelvesOwned != 0 {
		t.Errorf("slots_used/shelves_owned = %d/%d, want 0/0", resp.SlotsUsed, resp.ShelvesOwned)
	}
	if resp.NextShelfCost == nil || *resp.NextShelfCost != 300 {
		t.Errorf("next_shelf_cost = %v, want 300", resp.NextShelfCost)
	}
	if resp.SlotUpgradeCost != 150 {
		t.Errorf("slot_upgrade_cost = %d, want 150", resp.SlotUpgradeCost)
	}
	if resp.Balance != 370 {
		t.Errorf("balance = %d, want 370", resp.Balance)
	}
	if resp.InventoryList != nil {
		t.Errorf("inventory_list = %#v, want nil", resp.InventoryList)
	}
	for i, item := range resp.Slots {
		if item.SlotIndex != i+1 || item.Capacity != 10 {
			t.Errorf("slots[%d] index/capacity = %d/%d, want %d/10", i, item.SlotIndex, item.Capacity, i+1)
		}
		if item.MaterialID != nil {
			t.Errorf("slots[%d] material_id = %v, want nil", i, *item.MaterialID)
		}
		if item.MaterialName != "" || item.Amount != 0 || item.MaterialType != "" || item.MaterialLogo != nil ||
			item.Favorite || item.SoldCount != 0 || item.MaterialPrice != 0 || item.IsLegacyOverfull {
			t.Errorf("slots[%d] empty item has non-zero fields: %+v", i, item)
		}
		if want := at.Add(time.Duration(i+1) * time.Second); !item.DateTime.Equal(want) {
			t.Errorf("slots[%d] date_time = %v, want %v", i, item.DateTime, want)
		}
	}

	raw, err := json.Marshal(resp)
	if err != nil {
		t.Fatalf("json.Marshal(ExportResponse): %v", err)
	}
	assertJSONKeys(t, raw, "export", exportTopKeys...)
	if !strings.Contains(string(raw), `"inventory_list":null`) {
		t.Errorf("export JSON missing null inventory_list: %s", raw)
	}
	slotRaw, err := json.Marshal(resp.Slots[0])
	if err != nil {
		t.Fatalf("json.Marshal(SlotItem): %v", err)
	}
	assertJSONKeys(t, slotRaw, "empty slot", slotItemKeys...)
	var emptySlot map[string]json.RawMessage
	if err := json.Unmarshal(slotRaw, &emptySlot); err != nil {
		t.Fatalf("decode empty slot: %v", err)
	}
	if string(emptySlot["material_id"]) != "null" {
		t.Errorf("empty slot material_id = %s, want null", emptySlot["material_id"])
	}
	if string(emptySlot["material_logo"]) != "null" {
		t.Errorf("empty slot material_logo = %s, want null", emptySlot["material_logo"])
	}
}

func TestExportFilledPartialOverfullAndAggregate(t *testing.T) {
	f := newFixture()
	base := time.Date(2026, 12, 21, 14, 0, 0, 0, time.UTC)
	t1 := base.Add(1 * time.Minute)
	t2 := base.Add(2 * time.Minute)
	t3 := base.Add(3 * time.Minute)
	t4 := base.Add(4 * time.Minute)
	logo5 := testLogo("#7c5cff")
	logo6 := testLogo("#33c3a6")
	f.materials.materials[5] = materialdomain.Material{
		ID: 5, Name: "paper", Price: 10, Type: gameconfig.MaterialTypeSolid, Logo: logo5, SoldCount: 3,
	}
	f.materials.materials[6] = materialdomain.Material{
		ID: 6, Name: "gas", Price: 20, Type: gameconfig.MaterialTypeGas, Logo: logo6, SoldCount: 9,
	}
	f.favorites.favorites[5] = true
	f.users.user.Balance = 370

	slots := []domain.Slot{
		// Deliberately out of order: Export must order by slot_index asc.
		{ID: 13, UserID: testUserID, SlotIndex: 3, Capacity: 10, MaterialID: uintPtr(5), Amount: 35, DateTime: t3},
		{ID: 11, UserID: testUserID, SlotIndex: 1, Capacity: 10, MaterialID: uintPtr(5), Amount: 5, DateTime: t1},
		{ID: 12, UserID: testUserID, SlotIndex: 2, Capacity: 20, MaterialID: uintPtr(6), Amount: 12, DateTime: t2},
		{ID: 14, UserID: testUserID, SlotIndex: 4, Capacity: 10, DateTime: t4},
	}
	slots = append(slots, makeEmptySlots(10, base)[4:]...)
	f.slots.slots = slots

	resp, err := f.usecase.Export(f.ctx, testUserID)
	if err != nil {
		t.Fatalf("Export error: %v", err)
	}

	if resp.SlotsTotal != 10 || len(resp.Slots) != 10 || resp.SlotsUsed != 3 {
		t.Fatalf("total/len/used = %d/%d/%d, want 10/10/3", resp.SlotsTotal, len(resp.Slots), resp.SlotsUsed)
	}
	for i, item := range resp.Slots {
		if item.SlotIndex != i+1 {
			t.Fatalf("slots[%d].slot_index = %d, want %d (not ordered ascending)", i, item.SlotIndex, i+1)
		}
	}

	// Slot 1: filled paper, favorite, partial.
	s1 := resp.Slots[0]
	if s1.MaterialID == nil || *s1.MaterialID != 5 || s1.MaterialName != "paper" || s1.Amount != 5 ||
		s1.Capacity != 10 || s1.MaterialType != "solid" || s1.MaterialLogo == nil || *s1.MaterialLogo != logo5 ||
		!s1.Favorite || s1.SoldCount != 3 || s1.MaterialPrice != 10 || s1.IsLegacyOverfull || !s1.DateTime.Equal(t1) {
		t.Errorf("slot 1 = %+v, meta logo nil=%v", s1, s1.MaterialLogo == nil)
	}
	// Slot 2: filled gas, upgraded capacity 20, not favorite, not overfull.
	s2 := resp.Slots[1]
	if s2.MaterialID == nil || *s2.MaterialID != 6 || s2.MaterialName != "gas" || s2.Amount != 12 ||
		s2.Capacity != 20 || s2.MaterialType != "gas" || s2.MaterialLogo == nil || *s2.MaterialLogo != logo6 ||
		s2.Favorite || s2.SoldCount != 9 || s2.MaterialPrice != 20 || s2.IsLegacyOverfull || !s2.DateTime.Equal(t2) {
		t.Errorf("slot 2 = %+v", s2)
	}
	// Slot 3: overfull legacy paper slot (amount 35 > capacity 10), capacity stays 10.
	s3 := resp.Slots[2]
	if s3.MaterialID == nil || *s3.MaterialID != 5 || s3.Amount != 35 || s3.Capacity != 10 ||
		!s3.IsLegacyOverfull || !s3.Favorite || s3.MaterialType != "solid" || s3.MaterialLogo == nil ||
		*s3.MaterialLogo != logo5 || s3.SoldCount != 3 || s3.MaterialPrice != 10 || !s3.DateTime.Equal(t3) {
		t.Errorf("slot 3 = %+v", s3)
	}
	// Slot 4: empty keeps date_time, capacity and zero meta.
	s4 := resp.Slots[3]
	if s4.MaterialID != nil || s4.MaterialName != "" || s4.Amount != 0 || s4.Capacity != 10 ||
		s4.MaterialType != "" || s4.MaterialLogo != nil || s4.Favorite || s4.SoldCount != 0 || s4.MaterialPrice != 0 ||
		s4.IsLegacyOverfull || !s4.DateTime.Equal(t4) {
		t.Errorf("slot 4 = %+v", s4)
	}

	// Aggregate: paper = 5 + 35 = 40 from lowest slot 1 (id 11, date t1); gas = 12 from slot 2 (id 12).
	if len(resp.InventoryList) != 2 {
		t.Fatalf("len(inventory_list) = %d, want 2", len(resp.InventoryList))
	}
	p := resp.InventoryList[0]
	if p.ID != 11 || p.UserID != testUserID || p.MaterialID != 5 || p.MaterialName != "paper" || p.Amount != 40 ||
		p.MaterialType != "solid" || p.MaterialLogo == nil || *p.MaterialLogo != logo5 || !p.Favorite ||
		p.SoldCount != 3 || p.MaterialPrice != 10 || !p.DateTime.Equal(t1) {
		t.Errorf("inventory_list[0] = %+v", p)
	}
	g := resp.InventoryList[1]
	if g.ID != 12 || g.UserID != testUserID || g.MaterialID != 6 || g.MaterialName != "gas" || g.Amount != 12 ||
		g.MaterialType != "gas" || g.MaterialLogo == nil || *g.MaterialLogo != logo6 || g.Favorite ||
		g.SoldCount != 9 || g.MaterialPrice != 20 || !g.DateTime.Equal(t2) {
		t.Errorf("inventory_list[1] = %+v", g)
	}

	// Duplicate material must be loaded once per export.
	if got := f.materials.findCalls[5]; got != 1 {
		t.Errorf("material 5 lookups = %d, want 1 (cache)", got)
	}
	if got := f.materials.findCalls[6]; got != 1 {
		t.Errorf("material 6 lookups = %d, want 1", got)
	}

	if resp.NextShelfCost == nil || *resp.NextShelfCost != 300 || resp.ShelvesOwned != 0 ||
		resp.SlotUpgradeCost != 150 || resp.Balance != 370 {
		t.Errorf("totals = next %v shelves %d upgrade %d balance %d", resp.NextShelfCost, resp.ShelvesOwned, resp.SlotUpgradeCost, resp.Balance)
	}

	raw, err := json.Marshal(resp)
	if err != nil {
		t.Fatalf("json.Marshal(ExportResponse): %v", err)
	}
	assertJSONKeys(t, raw, "export", exportTopKeys...)
	slotRaw, _ := json.Marshal(resp.Slots[0])
	assertJSONKeys(t, slotRaw, "filled slot", slotItemKeys...)
	invRaw, _ := json.Marshal(resp.InventoryList[0])
	assertJSONKeys(t, invRaw, "inventory_list item", inventoryItemKeys...)
}

func TestExportMissingMaterialReturns404(t *testing.T) {
	f := newFixture()
	f.slots.slots = emptySlots(time.Now())
	f.slots.slots[2].MaterialID = uintPtr(99)
	f.slots.slots[2].Amount = 4

	_, err := f.usecase.Export(f.ctx, testUserID)
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
}

func TestExportZeroSlotRowsDefensive(t *testing.T) {
	f := newFixture()
	f.users.user.Balance = 100
	f.slots.slots = nil

	resp, err := f.usecase.Export(f.ctx, testUserID)
	if err != nil {
		t.Fatalf("Export error: %v", err)
	}
	if resp.Slots == nil {
		t.Fatal("Slots = nil, want non-nil empty slice")
	}
	if len(resp.Slots) != 0 || resp.SlotsTotal != 0 || resp.SlotsUsed != 0 || resp.ShelvesOwned != 0 {
		t.Errorf("zero-slot totals = len %d total %d used %d shelves %d, want all 0",
			len(resp.Slots), resp.SlotsTotal, resp.SlotsUsed, resp.ShelvesOwned)
	}
	if resp.NextShelfCost == nil || *resp.NextShelfCost != 300 {
		t.Errorf("zero-slot next_shelf_cost = %v, want 300", resp.NextShelfCost)
	}
	if resp.SlotUpgradeCost != 150 || resp.Balance != 100 {
		t.Errorf("zero-slot upgrade/balance = %d/%d, want 150/100", resp.SlotUpgradeCost, resp.Balance)
	}
	if resp.InventoryList != nil {
		t.Errorf("zero-slot inventory_list = %#v, want nil", resp.InventoryList)
	}

	raw, err := json.Marshal(resp)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	if !strings.Contains(string(raw), `"slots":[]`) {
		t.Errorf("zero-slot JSON slots is not []: %s", raw)
	}
	if !strings.Contains(string(raw), `"inventory_list":null`) {
		t.Errorf("zero-slot JSON inventory_list is not null: %s", raw)
	}
	if !strings.Contains(string(raw), `"next_shelf_cost":300`) {
		t.Errorf("zero-slot JSON next_shelf_cost is not 300: %s", raw)
	}
}

func TestExportShelfLevelsAndNextCost(t *testing.T) {
	tests := []struct {
		name         string
		slotCount    int
		wantShelves  int
		wantNextCost *int
		wantJSONCost string
	}{
		{name: "base 10 slots", slotCount: 10, wantShelves: 0, wantNextCost: intPtr(300), wantJSONCost: `"next_shelf_cost":300`},
		{name: "20 slots", slotCount: 20, wantShelves: 1, wantNextCost: intPtr(600), wantJSONCost: `"next_shelf_cost":600`},
		{name: "30 slots", slotCount: 30, wantShelves: 2, wantNextCost: intPtr(1200), wantJSONCost: `"next_shelf_cost":1200`},
		{name: "40 slots max", slotCount: 40, wantShelves: 3, wantNextCost: nil, wantJSONCost: `"next_shelf_cost":null`},
		{name: "35 slots non-step has no next shelf", slotCount: 35, wantShelves: 2, wantNextCost: nil, wantJSONCost: `"next_shelf_cost":null`},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.slots.slots = makeEmptySlots(tc.slotCount, time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC))

			resp, err := f.usecase.Export(f.ctx, testUserID)
			if err != nil {
				t.Fatalf("Export error: %v", err)
			}
			if resp.SlotsTotal != tc.slotCount || len(resp.Slots) != tc.slotCount {
				t.Fatalf("slots_total/len = %d/%d, want %d", resp.SlotsTotal, len(resp.Slots), tc.slotCount)
			}
			if resp.ShelvesOwned != tc.wantShelves {
				t.Errorf("shelves_owned = %d, want %d", resp.ShelvesOwned, tc.wantShelves)
			}
			gotCost := -1
			if resp.NextShelfCost != nil {
				gotCost = *resp.NextShelfCost
			}
			wantCost := -1
			if tc.wantNextCost != nil {
				wantCost = *tc.wantNextCost
			}
			if gotCost != wantCost {
				t.Errorf("next_shelf_cost = %d, want %d", gotCost, wantCost)
			}
			raw, err := json.Marshal(resp)
			if err != nil {
				t.Fatalf("json.Marshal: %v", err)
			}
			if !strings.Contains(string(raw), tc.wantJSONCost) {
				t.Errorf("JSON missing %s: %s", tc.wantJSONCost, raw)
			}
		})
	}
}

func intPtr(v int) *int { return &v }

func TestExportPropagatesRepositoryErrors(t *testing.T) {
	t.Run("list slots error", func(t *testing.T) {
		f := newFixture()
		boom := apperr.Internal(errors.New("db down"))
		f.slots.listErr = boom

		_, err := f.usecase.Export(f.ctx, testUserID)
		if !errors.Is(err, boom) {
			t.Fatalf("Export error = %v, want %v", err, boom)
		}
		assertCalls(t, f.calls, "slot.ListSlots")
	})

	t.Run("favorite error", func(t *testing.T) {
		f := newFixture()
		f.slots.slots = emptySlots(time.Now())
		boom := apperr.Internal(errors.New("favorites down"))
		f.favorites.err = boom

		_, err := f.usecase.Export(f.ctx, testUserID)
		if !errors.Is(err, boom) {
			t.Fatalf("Export error = %v, want %v", err, boom)
		}
		assertCalls(t, f.calls, "slot.ListSlots", "favorite.FindFavoriteIDs")
	})

	t.Run("user missing propagates 404 user not found", func(t *testing.T) {
		f := newFixture()
		f.slots.slots = emptySlots(time.Now())
		f.users.user.ID = 999 // FindByID(testUserID) -> not found

		_, err := f.usecase.Export(f.ctx, testUserID)
		assertAppErr(t, err, apperr.KindNotFound, lang.ErrorUserNotFound, lang.MessageUserNotFound)
	})

	t.Run("user repository internal error propagated", func(t *testing.T) {
		f := newFixture()
		f.slots.slots = emptySlots(time.Now())
		boom := apperr.Internal(errors.New("users down"))
		f.users.findErr = boom

		_, err := f.usecase.Export(f.ctx, testUserID)
		if !errors.Is(err, boom) {
			t.Fatalf("Export error = %v, want %v", err, boom)
		}
	})
}

// ---------------------------------------------------------------------------
// BuyShelf
// ---------------------------------------------------------------------------

func TestBuyShelfSuccess(t *testing.T) {
	tests := []struct {
		name         string
		slotCount    int
		balance      int
		wantCost     int
		wantTotal    int
		wantShelves  int
		wantBalance  int
		wantNextCost *int
		wantJSONNext string
	}{
		{
			name: "first shelf 10 to 20", slotCount: 10, balance: 500,
			wantCost: 300, wantTotal: 20, wantShelves: 1, wantBalance: 200, wantNextCost: intPtr(600),
			wantJSONNext: `"next_shelf_cost":600`,
		},
		{
			name: "second shelf 20 to 30", slotCount: 20, balance: 700,
			wantCost: 600, wantTotal: 30, wantShelves: 2, wantBalance: 100, wantNextCost: intPtr(1200),
			wantJSONNext: `"next_shelf_cost":1200`,
		},
		{
			name: "third shelf 30 to 40 max", slotCount: 30, balance: 1500,
			wantCost: 1200, wantTotal: 40, wantShelves: 3, wantBalance: 300, wantNextCost: nil,
			wantJSONNext: `"next_shelf_cost":null`,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
			f.slots.slots = makeEmptySlots(tc.slotCount, at)
			f.users.user.Balance = tc.balance

			resp, err := f.usecase.BuyShelf(f.ctx, testUserID)
			if err != nil {
				t.Fatalf("BuyShelf error: %v", err)
			}
			if resp.Message != lang.MessageShelfPurchasedSuccessfully {
				t.Errorf("message = %q, want %q", resp.Message, lang.MessageShelfPurchasedSuccessfully)
			}
			if resp.SlotsAdded != 10 || resp.SlotsTotal != tc.wantTotal || resp.ShelvesOwned != tc.wantShelves {
				t.Errorf("added/total/shelves = %d/%d/%d, want 10/%d/%d",
					resp.SlotsAdded, resp.SlotsTotal, resp.ShelvesOwned, tc.wantTotal, tc.wantShelves)
			}
			if resp.Cost != tc.wantCost || resp.Balance != tc.wantBalance {
				t.Errorf("cost/balance = %d/%d, want %d/%d", resp.Cost, resp.Balance, tc.wantCost, tc.wantBalance)
			}
			gotNext, wantNext := -1, -1
			if resp.NextShelfCost != nil {
				gotNext = *resp.NextShelfCost
			}
			if tc.wantNextCost != nil {
				wantNext = *tc.wantNextCost
			}
			if gotNext != wantNext {
				t.Errorf("next_shelf_cost = %d, want %d", gotNext, wantNext)
			}

			// Repo state: 10 new empty capacity-10 slots numbered after the old total.
			if len(f.slots.slots) != tc.wantTotal {
				t.Fatalf("slot rows = %d, want %d", len(f.slots.slots), tc.wantTotal)
			}
			for i := tc.slotCount; i < tc.wantTotal; i++ {
				s := f.slots.slots[i]
				if s.UserID != testUserID || s.SlotIndex != i+1 || s.Capacity != 10 || s.MaterialID != nil || s.Amount != 0 || s.DateTime.IsZero() {
					t.Errorf("appended slot[%d] = %+v", i, s)
				}
			}
			if f.slots.lastAppendN != 10 {
				t.Errorf("AppendShelf count = %d, want 10", f.slots.lastAppendN)
			}
			if f.users.debitCalls != 1 || f.users.lastDebited != tc.wantCost {
				t.Errorf("DebitBalance calls/amount = %d/%d, want 1/%d", f.users.debitCalls, f.users.lastDebited, tc.wantCost)
			}
			if f.users.user.Balance != tc.wantBalance {
				t.Errorf("stored balance = %d, want %d", f.users.user.Balance, tc.wantBalance)
			}
			if f.tx.beginCalls != 1 || f.tx.commitCalls != 1 || f.tx.rollbacks != 0 {
				t.Errorf("tx begin/commit/rollback = %d/%d/%d, want 1/1/0", f.tx.beginCalls, f.tx.commitCalls, f.tx.rollbacks)
			}
			assertCalls(t, f.calls,
				"tx.begin",
				"slot.CountSlots",
				"user.DebitBalance",
				"slot.AppendShelf",
				"user.FindByID",
				"tx.commit",
			)

			raw, err := json.Marshal(resp)
			if err != nil {
				t.Fatalf("json.Marshal: %v", err)
			}
			assertJSONKeys(t, raw, "buy shelf", buyShelfKeys...)
			if !strings.Contains(string(raw), tc.wantJSONNext) {
				t.Errorf("JSON missing %s: %s", tc.wantJSONNext, raw)
			}
		})
	}
}

func TestBuyShelfMaxShelvesBeforeBalance(t *testing.T) {
	for _, tc := range []struct {
		name  string
		slots int
	}{
		{name: "max 40 slots with high balance", slots: 40},
		{name: "beyond max 50 slots with high balance", slots: 50},
		{name: "non-standard slot count is not purchasable", slots: 15},
		{name: "non-standard 35 slots is not purchasable", slots: 35},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.slots.slots = makeEmptySlots(tc.slots, time.Now())
			f.users.user.Balance = 10_000

			_, err := f.usecase.BuyShelf(f.ctx, testUserID)
			assertAppErr(t, err, apperr.KindConflict, lang.ErrorMaxInventoryShelves, lang.MessageMaxInventoryShelves)

			if f.users.debitCalls != 0 {
				t.Errorf("DebitBalance called %d times, want 0 (max check precedes balance)", f.users.debitCalls)
			}
			if f.slots.appendCalls != 0 {
				t.Errorf("AppendShelf called %d times, want 0", f.slots.appendCalls)
			}
			if f.users.user.Balance != 10_000 {
				t.Errorf("balance = %d, want unchanged 10000", f.users.user.Balance)
			}
			if len(f.slots.slots) != tc.slots {
				t.Errorf("slot rows = %d, want unchanged %d", len(f.slots.slots), tc.slots)
			}
			if f.tx.rollbacks != 1 || f.tx.commitCalls != 0 {
				t.Errorf("tx rollback/commit = %d/%d, want 1/0", f.tx.rollbacks, f.tx.commitCalls)
			}
			assertCalls(t, f.calls, "tx.begin", "slot.CountSlots", "tx.rollback")
		})
	}
}

func TestBuyShelfInsufficientBalance(t *testing.T) {
	for _, tc := range []struct {
		name  string
		slots int
		cost  int
	}{
		{name: "first shelf costs 300", slots: 10, cost: 300},
		{name: "second shelf costs 600", slots: 20, cost: 600},
		{name: "third shelf costs 1200", slots: 30, cost: 1200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.slots.slots = makeEmptySlots(tc.slots, time.Now())
			f.users.user.Balance = tc.cost - 1

			_, err := f.usecase.BuyShelf(f.ctx, testUserID)
			assertAppErr(t, err, apperr.KindConflict, lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)

			if f.users.debitCalls != 1 || f.users.lastDebited != tc.cost {
				t.Errorf("DebitBalance calls/amount = %d/%d, want 1/%d", f.users.debitCalls, f.users.lastDebited, tc.cost)
			}
			if f.slots.appendCalls != 0 {
				t.Errorf("AppendShelf called %d times, want 0", f.slots.appendCalls)
			}
			if f.users.user.Balance != tc.cost-1 || len(f.slots.slots) != tc.slots {
				t.Errorf("balance/slots = %d/%d, want unchanged %d/%d", f.users.user.Balance, len(f.slots.slots), tc.cost-1, tc.slots)
			}
			if f.tx.rollbacks != 1 || f.tx.commitCalls != 0 {
				t.Errorf("tx rollback/commit = %d/%d, want 1/0", f.tx.rollbacks, f.tx.commitCalls)
			}
			assertCalls(t, f.calls, "tx.begin", "slot.CountSlots", "user.DebitBalance", "tx.rollback")
		})
	}
}

func TestBuyShelfRollbackOnAppendFailure(t *testing.T) {
	f := newFixture()
	f.slots.slots = makeEmptySlots(10, time.Now())
	f.users.user.Balance = 500
	boom := apperr.Internal(errors.New("insert failed"))
	f.slots.appendErr = boom

	_, err := f.usecase.BuyShelf(f.ctx, testUserID)
	if !errors.Is(err, boom) {
		t.Fatalf("BuyShelf error = %v, want %v", err, boom)
	}
	if f.users.user.Balance != 500 {
		t.Errorf("balance = %d, want rolled back 500", f.users.user.Balance)
	}
	if len(f.slots.slots) != 10 {
		t.Errorf("slot rows = %d, want rolled back 10", len(f.slots.slots))
	}
	if f.tx.rollbacks != 1 || f.tx.commitCalls != 0 {
		t.Errorf("tx rollback/commit = %d/%d, want 1/0", f.tx.rollbacks, f.tx.commitCalls)
	}
	assertCalls(t, f.calls, "tx.begin", "slot.CountSlots", "user.DebitBalance", "slot.AppendShelf", "tx.rollback")
}

func TestBuyShelfRollbackOnUserReadFailure(t *testing.T) {
	f := newFixture()
	f.slots.slots = makeEmptySlots(10, time.Now())
	f.users.user.Balance = 500
	boom := apperr.Internal(errors.New("user read failed"))
	f.users.findErr = boom

	_, err := f.usecase.BuyShelf(f.ctx, testUserID)
	if !errors.Is(err, boom) {
		t.Fatalf("BuyShelf error = %v, want %v", err, boom)
	}
	if f.users.user.Balance != 500 || len(f.slots.slots) != 10 {
		t.Errorf("after rollback balance/slots = %d/%d, want 500/10", f.users.user.Balance, len(f.slots.slots))
	}
	if f.tx.rollbacks != 1 || f.tx.commitCalls != 0 {
		t.Errorf("tx rollback/commit = %d/%d, want 1/0", f.tx.rollbacks, f.tx.commitCalls)
	}
	assertCalls(t, f.calls, "tx.begin", "slot.CountSlots", "user.DebitBalance", "slot.AppendShelf", "user.FindByID", "tx.rollback")
}

func TestBuyShelfPropagatesCountAndDebitErrors(t *testing.T) {
	t.Run("count error", func(t *testing.T) {
		f := newFixture()
		boom := apperr.Internal(errors.New("count failed"))
		f.slots.countErr = boom

		_, err := f.usecase.BuyShelf(f.ctx, testUserID)
		if !errors.Is(err, boom) {
			t.Fatalf("BuyShelf error = %v, want %v", err, boom)
		}
		assertCalls(t, f.calls, "tx.begin", "slot.CountSlots", "tx.rollback")
	})

	t.Run("debit repository error", func(t *testing.T) {
		f := newFixture()
		f.slots.slots = makeEmptySlots(10, time.Now())
		boom := apperr.Internal(errors.New("debit failed"))
		f.users.debitErr = boom

		_, err := f.usecase.BuyShelf(f.ctx, testUserID)
		if !errors.Is(err, boom) {
			t.Fatalf("BuyShelf error = %v, want %v", err, boom)
		}
		if f.slots.appendCalls != 0 {
			t.Errorf("AppendShelf called %d times, want 0", f.slots.appendCalls)
		}
		if f.tx.rollbacks != 1 {
			t.Errorf("rollbacks = %d, want 1", f.tx.rollbacks)
		}
	})
}

// ---------------------------------------------------------------------------
// UpgradeSlot
// ---------------------------------------------------------------------------

func TestUpgradeSlotInvalidIndex(t *testing.T) {
	for _, idx := range []int{0, -1, -42} {
		f := newFixture()
		f.slots.slots = makeEmptySlots(10, time.Now())

		_, err := f.usecase.UpgradeSlot(f.ctx, testUserID, idx)
		assertAppErr(t, err, apperr.KindBadRequest, lang.ErrorInvalidSlotIndex, lang.MessageInvalidSlotIndex)
		if f.tx.beginCalls != 0 {
			t.Errorf("idx %d: tx started %d times, want 0", idx, f.tx.beginCalls)
		}
		if len(*f.calls) != 0 {
			t.Errorf("idx %d: repository calls = %v, want none", idx, *f.calls)
		}
	}
}

func TestUpgradeSlotNotFound(t *testing.T) {
	f := newFixture()
	f.slots.slots = makeEmptySlots(10, time.Now())

	_, err := f.usecase.UpgradeSlot(f.ctx, testUserID, 11)
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorSlotNotFound, lang.MessageSlotNotFound)
	if f.users.debitCalls != 0 || f.slots.upgradeCalls != 0 {
		t.Errorf("debit/upgrade calls = %d/%d, want 0/0", f.users.debitCalls, f.slots.upgradeCalls)
	}
	if f.users.user.Balance != 500 || f.tx.rollbacks != 1 {
		t.Errorf("balance/rollbacks = %d/%d, want 500/1", f.users.user.Balance, f.tx.rollbacks)
	}
	assertCalls(t, f.calls, "tx.begin", "slot.FindSlotByIndex", "tx.rollback")
}

func TestUpgradeSlotAlreadyUpgradedBeforeBalance(t *testing.T) {
	f := newFixture()
	f.slots.slots = makeEmptySlots(10, time.Now())
	f.slots.slots[1].Capacity = gameconfig.SlotUpgradedCapacity
	f.users.user.Balance = 500

	_, err := f.usecase.UpgradeSlot(f.ctx, testUserID, 2)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded)

	if f.users.debitCalls != 0 {
		t.Errorf("DebitBalance called %d times, want 0 (capacity check precedes balance)", f.users.debitCalls)
	}
	if f.slots.upgradeCalls != 0 {
		t.Errorf("UpgradeSlot repo called %d times, want 0", f.slots.upgradeCalls)
	}
	if f.users.user.Balance != 500 || f.slots.slots[1].Capacity != 20 {
		t.Errorf("balance/capacity = %d/%d, want unchanged 500/20", f.users.user.Balance, f.slots.slots[1].Capacity)
	}
	if f.tx.rollbacks != 1 || f.tx.commitCalls != 0 {
		t.Errorf("rollback/commit = %d/%d, want 1/0", f.tx.rollbacks, f.tx.commitCalls)
	}
	assertCalls(t, f.calls, "tx.begin", "slot.FindSlotByIndex", "tx.rollback")
}

func TestUpgradeSlotInsufficientBalance(t *testing.T) {
	f := newFixture()
	f.slots.slots = makeEmptySlots(10, time.Now())
	f.users.user.Balance = 149

	_, err := f.usecase.UpgradeSlot(f.ctx, testUserID, 1)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)

	if f.users.debitCalls != 1 || f.users.lastDebited != 150 {
		t.Errorf("DebitBalance calls/amount = %d/%d, want 1/150", f.users.debitCalls, f.users.lastDebited)
	}
	if f.slots.upgradeCalls != 0 {
		t.Errorf("UpgradeSlot repo called %d times, want 0", f.slots.upgradeCalls)
	}
	if f.users.user.Balance != 149 || f.slots.slots[0].Capacity != 10 {
		t.Errorf("balance/capacity = %d/%d, want unchanged 149/10", f.users.user.Balance, f.slots.slots[0].Capacity)
	}
	if f.tx.rollbacks != 1 || f.tx.commitCalls != 0 {
		t.Errorf("rollback/commit = %d/%d, want 1/0", f.tx.rollbacks, f.tx.commitCalls)
	}
	assertCalls(t, f.calls, "tx.begin", "slot.FindSlotByIndex", "user.DebitBalance", "tx.rollback")
}

func TestUpgradeSlotSuccessOnEmptySlot(t *testing.T) {
	f := newFixture()
	at := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)
	f.slots.slots = makeEmptySlots(10, at)
	f.users.user.Balance = 500
	f.favorites.favorites[5] = true

	resp, err := f.usecase.UpgradeSlot(f.ctx, testUserID, 2)
	if err != nil {
		t.Fatalf("UpgradeSlot error: %v", err)
	}
	if resp.Message != lang.MessageSlotUpgradedSuccessfully {
		t.Errorf("message = %q, want %q", resp.Message, lang.MessageSlotUpgradedSuccessfully)
	}
	if resp.Cost != 150 || resp.Balance != 350 {
		t.Errorf("cost/balance = %d/%d, want 150/350", resp.Cost, resp.Balance)
	}
	wantTime := at.Add(2 * time.Second)
	slot := resp.Slot
	if slot.SlotIndex != 2 || slot.Capacity != 20 || slot.MaterialID != nil || slot.MaterialName != "" ||
		slot.Amount != 0 || slot.MaterialType != "" || slot.MaterialLogo != nil || slot.Favorite ||
		slot.SoldCount != 0 || slot.MaterialPrice != 0 || !slot.DateTime.Equal(wantTime) || slot.IsLegacyOverfull {
		t.Errorf("slot = %+v, want upgraded empty slot (cap 20, zero meta, date preserved)", slot)
	}
	if f.slots.slots[1].Capacity != 20 {
		t.Errorf("stored capacity = %d, want 20", f.slots.slots[1].Capacity)
	}
	if f.users.user.Balance != 350 {
		t.Errorf("stored balance = %d, want 350", f.users.user.Balance)
	}
	if len(f.materials.findCalls) != 0 {
		t.Errorf("material lookups = %v, want none for an empty slot", f.materials.findCalls)
	}
	if f.tx.commitCalls != 1 || f.tx.rollbacks != 0 {
		t.Errorf("commit/rollback = %d/%d, want 1/0", f.tx.commitCalls, f.tx.rollbacks)
	}
	assertCalls(t, f.calls,
		"tx.begin",
		"slot.FindSlotByIndex",
		"user.DebitBalance",
		"slot.UpgradeSlot",
		"slot.FindSlotByIndex",
		"favorite.FindFavoriteIDs",
		"user.FindByID",
		"tx.commit",
	)

	raw, err := json.Marshal(resp)
	if err != nil {
		t.Fatalf("json.Marshal: %v", err)
	}
	assertJSONKeys(t, raw, "upgrade slot", upgradeTopKeys...)
	slotRaw, _ := json.Marshal(resp.Slot)
	assertJSONKeys(t, slotRaw, "upgrade slot item", slotItemKeys...)
}

func TestUpgradeSlotSuccessOnFilledSlot(t *testing.T) {
	f := newFixture()
	at := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)
	f.slots.slots = makeEmptySlots(10, at)
	f.slots.slots[2].MaterialID = uintPtr(5)
	f.slots.slots[2].Amount = 7
	logo := testLogo("#f4b942")
	f.materials.materials[5] = materialdomain.Material{
		ID: 5, Name: "paper", Price: 10, Type: gameconfig.MaterialTypeSolid, Logo: logo, SoldCount: 3,
	}
	f.favorites.favorites[5] = true
	f.users.user.Balance = 500

	resp, err := f.usecase.UpgradeSlot(f.ctx, testUserID, 3)
	if err != nil {
		t.Fatalf("UpgradeSlot error: %v", err)
	}
	slot := resp.Slot
	if slot.SlotIndex != 3 || slot.Capacity != 20 || slot.MaterialID == nil || *slot.MaterialID != 5 ||
		slot.MaterialName != "paper" || slot.Amount != 7 || slot.MaterialType != "solid" ||
		slot.MaterialLogo == nil || *slot.MaterialLogo != logo || !slot.Favorite || slot.SoldCount != 3 ||
		slot.MaterialPrice != 10 || slot.IsLegacyOverfull || !slot.DateTime.Equal(at.Add(3*time.Second)) {
		t.Errorf("slot = %+v", slot)
	}
	if resp.Cost != 150 || resp.Balance != 350 || resp.Message != lang.MessageSlotUpgradedSuccessfully {
		t.Errorf("cost/balance/message = %d/%d/%q", resp.Cost, resp.Balance, resp.Message)
	}
	if f.slots.slots[2].Capacity != 20 || f.slots.slots[2].Amount != 7 {
		t.Errorf("stored slot = %+v, want cap 20 amount 7", f.slots.slots[2])
	}
	if f.slots.upgradeCalls != 1 {
		t.Errorf("UpgradeSlot repo calls = %d, want 1", f.slots.upgradeCalls)
	}
}

func TestUpgradeSlotAllowsOverfullLegacySlot(t *testing.T) {
	f := newFixture()
	at := time.Date(2026, 3, 4, 5, 6, 7, 0, time.UTC)
	f.slots.slots = makeEmptySlots(10, at)
	f.slots.slots[0].MaterialID = uintPtr(5)
	f.slots.slots[0].Amount = 35 // overfull at capacity 10 and still over 20 after upgrade
	logo := testLogo("#7c5cff")
	f.materials.materials[5] = materialdomain.Material{
		ID: 5, Name: "paper", Price: 10, Type: gameconfig.MaterialTypeSolid, Logo: logo, SoldCount: 3,
	}
	f.users.user.Balance = 500

	resp, err := f.usecase.UpgradeSlot(f.ctx, testUserID, 1)
	if err != nil {
		t.Fatalf("UpgradeSlot error: %v", err)
	}
	slot := resp.Slot
	if slot.Capacity != 20 || slot.Amount != 35 || !slot.IsLegacyOverfull {
		t.Errorf("slot capacity/amount/overfull = %d/%d/%v, want 20/35/true", slot.Capacity, slot.Amount, slot.IsLegacyOverfull)
	}
	if slot.MaterialID == nil || *slot.MaterialID != 5 || slot.MaterialName != "paper" || slot.MaterialType != "solid" {
		t.Errorf("overfull slot meta = %+v", slot)
	}
	if f.slots.slots[0].Capacity != 20 || f.slots.slots[0].Amount != 35 {
		t.Errorf("stored overfull slot = %+v, want cap 20 amount 35", f.slots.slots[0])
	}
}

func TestUpgradeSlotRollbacksOnLateFailures(t *testing.T) {
	tests := []struct {
		name     string
		setup    func(f *fixture)
		wantKind apperr.Kind
		wantName string
		wantMsg  string
	}{
		{
			name: "upgrade repository conflict (race)",
			setup: func(f *fixture) {
				f.slots.upgradeErr = apperr.Conflict(lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded)
			},
			wantKind: apperr.KindConflict,
			wantName: lang.ErrorSlotAlreadyUpgraded,
			wantMsg:  lang.MessageSlotAlreadyUpgraded,
		},
		{
			name: "reload slot failure after upgrade",
			setup: func(f *fixture) {
				f.slots.findErrOnCall = 2
				f.slots.findErr = apperr.Internal(errors.New("reload failed"))
			},
			wantKind: apperr.KindInternal,
			wantName: lang.ErrorUnexpected,
			wantMsg:  lang.MessageUnexpected,
		},
		{
			name: "favorite lookup failure",
			setup: func(f *fixture) {
				f.favorites.err = apperr.Internal(errors.New("favorites failed"))
			},
			wantKind: apperr.KindInternal,
			wantName: lang.ErrorUnexpected,
			wantMsg:  lang.MessageUnexpected,
		},
		{
			name: "user read failure",
			setup: func(f *fixture) {
				f.users.findErr = apperr.Internal(errors.New("user read failed"))
			},
			wantKind: apperr.KindInternal,
			wantName: lang.ErrorUnexpected,
			wantMsg:  lang.MessageUnexpected,
		},
		{
			name: "missing material for filled slot",
			setup: func(f *fixture) {
				f.slots.slots[0].MaterialID = uintPtr(99)
				f.slots.slots[0].Amount = 4
			},
			wantKind: apperr.KindNotFound,
			wantName: lang.ErrorMaterialNotFound,
			wantMsg:  lang.MessageMaterialNotFound,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.slots.slots = makeEmptySlots(10, time.Now())
			f.users.user.Balance = 500
			tc.setup(f)

			_, err := f.usecase.UpgradeSlot(f.ctx, testUserID, 1)
			assertAppErr(t, err, tc.wantKind, tc.wantName, tc.wantMsg)

			if f.users.user.Balance != 500 {
				t.Errorf("balance = %d, want rolled back 500", f.users.user.Balance)
			}
			if f.slots.slots[0].Capacity != 10 {
				t.Errorf("capacity = %d, want rolled back 10", f.slots.slots[0].Capacity)
			}
			if f.tx.rollbacks != 1 || f.tx.commitCalls != 0 {
				t.Errorf("tx rollback/commit = %d/%d, want 1/0", f.tx.rollbacks, f.tx.commitCalls)
			}
			if got := f.users.user.Balance; got != 500 {
				t.Errorf("fake balance = %d, want 500", got)
			}
		})
	}
}
