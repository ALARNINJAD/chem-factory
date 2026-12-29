package usecase

import (
	"context"
	"errors"
	"math"
	"reflect"
	"testing"
	"time"

	"chem-factory/internal/modules/market/core/dto"
	"chem-factory/internal/modules/market/core/port"
	marketdomain "chem-factory/internal/modules/market/domain"
	materialdomain "chem-factory/internal/modules/material/domain"
	robotdomain "chem-factory/internal/modules/robotevents/domain"
	userdomain "chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	o "chem-factory/pkg/dto"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
)

type recorder struct {
	calls       []string
	txBegins    int
	txCommits   int
	txRollbacks int
}

func (r *recorder) add(name string) { r.calls = append(r.calls, name) }

type (
	balanceCall struct {
		userID uint
		amount int
	}
	takeCall struct {
		id     uint
		amount int
	}
	consumeCall struct {
		userID, materialID uint
		amount             int
	}
	addCall struct {
		userID, materialID uint
		amount             int
		now                time.Time
	}
	incrementCall struct {
		materialID uint
		amount     int
	}
	cappedCall struct {
		userID, materialID         uint
		amount, maxListed, maxList int
		npcBuyAt                   time.Time
		now                        time.Time
	}
	dueCall struct {
		now   time.Time
		limit int
	}
	favCall struct {
		userID, materialID uint
	}
)

type fakeUserRepo struct {
	rec *recorder

	usernames   map[uint]string
	users       map[uint]userdomain.User
	usernameErr error
	findErr     error
	findErrs    map[uint]error
	debitErr    error
	creditErr   error
	creditErrs  map[uint]error
	updateErr   error
	updateErrs  map[uint]error

	userFinds []uint
	debits    []balanceCall
	credits   []balanceCall
	updates   []userdomain.User
}

func (f *fakeUserRepo) FindUsernameByID(_ context.Context, id uint) (string, error) {
	f.rec.add("user.FindUsernameByID")
	if f.usernameErr != nil {
		return "", f.usernameErr
	}
	name, ok := f.usernames[id]
	if !ok {
		return "", apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound)
	}
	return name, nil
}

func (f *fakeUserRepo) FindByID(_ context.Context, id uint) (userdomain.User, error) {
	f.rec.add("user.FindByID")
	f.userFinds = append(f.userFinds, id)
	if err := f.findErrs[id]; err != nil {
		return userdomain.User{}, err
	}
	if f.findErr != nil {
		return userdomain.User{}, f.findErr
	}
	user, ok := f.users[id]
	if !ok {
		return userdomain.User{}, apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound)
	}
	return user, nil
}

func (f *fakeUserRepo) DebitBalance(_ context.Context, id uint, amount int) error {
	f.rec.add("user.DebitBalance")
	if f.debitErr != nil {
		return f.debitErr
	}
	f.debits = append(f.debits, balanceCall{id, amount})
	return nil
}

func (f *fakeUserRepo) CreditBalance(_ context.Context, id uint, amount int) error {
	f.rec.add("user.CreditBalance")
	if err := f.creditErrs[id]; err != nil {
		return err
	}
	if f.creditErr != nil {
		return f.creditErr
	}
	f.credits = append(f.credits, balanceCall{id, amount})
	return nil
}

func (f *fakeUserRepo) UpdateLevelXPByID(_ context.Context, user userdomain.User) error {
	f.rec.add("user.UpdateLevelXPByID")
	if err := f.updateErrs[user.ID]; err != nil {
		return err
	}
	if f.updateErr != nil {
		return f.updateErr
	}
	f.updates = append(f.updates, user)
	f.users[user.ID] = user
	return nil
}

type fakeMaterialRepo struct {
	rec *recorder

	materials  map[uint]materialdomain.Material
	names      map[uint]string
	prices     map[uint]int
	soldCounts map[uint]int

	findErr       error
	nameErr       error
	priceErr      error
	incrementErr  error
	soldCountErr  error
	increments    []incrementCall
	soldCountRead []uint
}

func (f *fakeMaterialRepo) FindNameByID(_ context.Context, id uint) (string, error) {
	f.rec.add("material.FindNameByID")
	if f.nameErr != nil {
		return "", f.nameErr
	}
	return f.names[id], nil
}

func (f *fakeMaterialRepo) FindPriceByID(_ context.Context, id uint) (int, error) {
	f.rec.add("material.FindPriceByID")
	if f.priceErr != nil {
		return 0, f.priceErr
	}
	return f.prices[id], nil
}

func (f *fakeMaterialRepo) FindByID(_ context.Context, id uint) (materialdomain.Material, error) {
	f.rec.add("material.FindByID")
	if f.findErr != nil {
		return materialdomain.Material{}, f.findErr
	}
	material, ok := f.materials[id]
	if !ok {
		return materialdomain.Material{}, apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
	}
	return material, nil
}

func (f *fakeMaterialRepo) IncrementSoldCount(_ context.Context, materialID uint, amount int) error {
	f.rec.add("material.IncrementSoldCount")
	f.increments = append(f.increments, incrementCall{materialID, amount})
	return f.incrementErr
}

func (f *fakeMaterialRepo) FindSoldCountByID(_ context.Context, materialID uint) (int, error) {
	f.rec.add("material.FindSoldCountByID")
	f.soldCountRead = append(f.soldCountRead, materialID)
	if f.soldCountErr != nil {
		return 0, f.soldCountErr
	}
	return f.soldCounts[materialID], nil
}

type fakeMarketRepo struct {
	rec *recorder

	list      []marketdomain.Market
	exportErr error
	market    marketdomain.Market
	findErr   error
	// byID switches FindByID to a per-id lookup (missing ids report NotFound);
	// findByIDErr overrides the result for individual ids.
	byID        map[uint]marketdomain.Market
	findByIDErr map[uint]error
	findIDs     []uint
	takeOut     bool
	takeOuts    map[uint]bool
	takeErr     error
	takeErrs    map[uint]error
	cappedErr   error
	used        int
	countErr    error
	addErr      error

	due      []marketdomain.Market
	dueErr   error
	dueCalls []dueCall

	takes      []takeCall
	cappeds    []cappedCall
	countCalls []uint
}

func (f *fakeMarketRepo) Export(_ context.Context) ([]marketdomain.Market, error) {
	f.rec.add("market.Export")
	return f.list, f.exportErr
}

func (f *fakeMarketRepo) FindByID(_ context.Context, id uint) (marketdomain.Market, error) {
	f.rec.add("market.FindByID")
	f.findIDs = append(f.findIDs, id)
	if f.byID != nil {
		if err := f.findByIDErr[id]; err != nil {
			return marketdomain.Market{}, err
		}
		if m, ok := f.byID[id]; ok {
			return m, nil
		}
		return marketdomain.Market{}, apperr.NotFound(lang.ErrorMarketNotFound, lang.MessageMarketNotFound)
	}
	if f.findErr != nil {
		return marketdomain.Market{}, f.findErr
	}
	return f.market, nil
}

func (f *fakeMarketRepo) Take(_ context.Context, id uint, amount int) (bool, error) {
	f.rec.add("market.Take")
	f.takes = append(f.takes, takeCall{id, amount})
	if err := f.takeErrs[id]; err != nil {
		return false, err
	}
	if f.takeOuts != nil {
		return f.takeOuts[id], nil
	}
	if f.takeErr != nil {
		return false, f.takeErr
	}
	return f.takeOut, nil
}

func (f *fakeMarketRepo) AddOrIncreaseCapped(_ context.Context, userID, materialID uint, amount, maxListed, maxListings int, npcBuyAt time.Time, now time.Time) error {
	f.rec.add("market.AddOrIncreaseCapped")
	f.cappeds = append(f.cappeds, cappedCall{userID, materialID, amount, maxListed, maxListings, npcBuyAt, now})
	return f.cappedErr
}

func (f *fakeMarketRepo) FindDueForWorkshopBuy(_ context.Context, now time.Time, limit int) ([]marketdomain.Market, error) {
	f.rec.add("market.FindDueForWorkshopBuy")
	f.dueCalls = append(f.dueCalls, dueCall{now, limit})
	if f.dueErr != nil {
		return nil, f.dueErr
	}
	return f.due, nil
}

func (f *fakeMarketRepo) CountUserListings(_ context.Context, userID uint) (int, error) {
	f.rec.add("market.CountUserListings")
	f.countCalls = append(f.countCalls, userID)
	if f.countErr != nil {
		return 0, f.countErr
	}
	return f.used, nil
}

func (f *fakeMarketRepo) Add(_ context.Context, market marketdomain.Market) error {
	f.rec.add("market.Add")
	return f.addErr
}

func (f *fakeMarketRepo) CheckAdminMarketExists(_ context.Context, materialID uint) (bool, error) {
	f.rec.add("market.CheckAdminMarketExists")
	return false, nil
}

type fakeMarketSlotRepo struct {
	rec *recorder

	total     int
	totalErr  error
	ensureErr error
	expandErr error

	ensures []uint
	totals  []uint
	expands []uint
}

func (f *fakeMarketSlotRepo) GetTotal(_ context.Context, userID uint) (int, error) {
	f.rec.add("marketSlot.GetTotal")
	f.totals = append(f.totals, userID)
	if f.totalErr != nil {
		return 0, f.totalErr
	}
	return f.total, nil
}

func (f *fakeMarketSlotRepo) EnsureRow(_ context.Context, userID uint) error {
	f.rec.add("marketSlot.EnsureRow")
	f.ensures = append(f.ensures, userID)
	return f.ensureErr
}

func (f *fakeMarketSlotRepo) Expand(_ context.Context, userID uint) error {
	f.rec.add("marketSlot.Expand")
	f.expands = append(f.expands, userID)
	return f.expandErr
}

type fakeInventoryRepo struct {
	rec *recorder

	consumeErr error
	addErr     error

	consumes []consumeCall
	adds     []addCall
}

func (f *fakeInventoryRepo) ConsumeFromSlots(_ context.Context, userID, materialID uint, amount int) error {
	f.rec.add("inventory.ConsumeFromSlots")
	f.consumes = append(f.consumes, consumeCall{userID, materialID, amount})
	return f.consumeErr
}

func (f *fakeInventoryRepo) AddToSlots(_ context.Context, userID, materialID uint, amount int, now time.Time) error {
	f.rec.add("inventory.AddToSlots")
	f.adds = append(f.adds, addCall{userID, materialID, amount, now})
	return f.addErr
}

type fakeRobotEventRepo struct {
	rec       *recorder
	createErr error
	events    []robotdomain.RobotEvent
}

func (f *fakeRobotEventRepo) Create(_ context.Context, event robotdomain.RobotEvent) error {
	f.rec.add("robot.Create")
	if f.createErr != nil {
		return f.createErr
	}
	f.events = append(f.events, event)
	return nil
}

type fakeFavoriteRepo struct {
	rec *recorder

	favorites  map[uint]bool
	findErr    error
	isFavorite bool
	isErr      error

	findCalls []uint
	isCalls   []favCall
}

func (f *fakeFavoriteRepo) FindFavoriteIDs(_ context.Context, userID uint) (map[uint]bool, error) {
	f.rec.add("favorite.FindFavoriteIDs")
	f.findCalls = append(f.findCalls, userID)
	if f.findErr != nil {
		return nil, f.findErr
	}
	return f.favorites, nil
}

func (f *fakeFavoriteRepo) IsFavorite(_ context.Context, userID, materialID uint) (bool, error) {
	f.rec.add("favorite.IsFavorite")
	f.isCalls = append(f.isCalls, favCall{userID, materialID})
	if f.isErr != nil {
		return false, f.isErr
	}
	return f.isFavorite, nil
}

type fakeTransactor struct{ rec *recorder }

func (f *fakeTransactor) WithTx(ctx context.Context, fn func(ctx context.Context) error) error {
	f.rec.add("tx.WithTx")
	f.rec.txBegins++
	if err := fn(ctx); err != nil {
		f.rec.txRollbacks++
		f.rec.add("tx.Rollback")
		return err
	}
	f.rec.txCommits++
	f.rec.add("tx.Commit")
	return nil
}

var (
	_ port.UserRepository       = (*fakeUserRepo)(nil)
	_ port.MaterialRepository   = (*fakeMaterialRepo)(nil)
	_ port.MarketRepository     = (*fakeMarketRepo)(nil)
	_ port.MarketSlotRepository = (*fakeMarketSlotRepo)(nil)
	_ port.InventoryRepository  = (*fakeInventoryRepo)(nil)
	_ port.RobotEventRepository = (*fakeRobotEventRepo)(nil)
	_ port.FavoriteRepository   = (*fakeFavoriteRepo)(nil)
	_ port.Transactor           = (*fakeTransactor)(nil)
)

type fixture struct {
	rec       *recorder
	users     *fakeUserRepo
	materials *fakeMaterialRepo
	markets   *fakeMarketRepo
	slots     *fakeMarketSlotRepo
	inventory *fakeInventoryRepo
	robots    *fakeRobotEventRepo
	favorites *fakeFavoriteRepo
	tx        *fakeTransactor
	usecase   *marketUsecase
}

func newFixture() *fixture {
	rec := &recorder{}
	f := &fixture{
		rec: rec,
		users: &fakeUserRepo{
			rec:       rec,
			usernames: map[uint]string{},
			users:     map[uint]userdomain.User{},
		},
		materials: &fakeMaterialRepo{
			rec:        rec,
			materials:  map[uint]materialdomain.Material{},
			names:      map[uint]string{},
			prices:     map[uint]int{},
			soldCounts: map[uint]int{},
		},
		markets:   &fakeMarketRepo{rec: rec},
		slots:     &fakeMarketSlotRepo{rec: rec, total: 10},
		inventory: &fakeInventoryRepo{rec: rec},
		robots:    &fakeRobotEventRepo{rec: rec},
		favorites: &fakeFavoriteRepo{rec: rec, favorites: map[uint]bool{}},
		tx:        &fakeTransactor{rec: rec},
	}
	f.usecase = NewMarketUsecase(f.materials, f.users, f.markets, f.slots, f.inventory, f.robots, f.favorites, f.tx)
	return f
}

func assertCalls(t *testing.T, got []string, want ...string) {
	t.Helper()
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("calls = %v, want %v", got, want)
	}
}

func assertAppErr(t *testing.T, err error, kind apperr.Kind, name string) {
	t.Helper()
	if err == nil {
		t.Fatalf("got nil error, want kind %s name %q", kind, name)
	}
	if ae := apperr.From(err); ae.Kind != kind || ae.Name != name {
		t.Fatalf("error = kind %s name %q (message %q), want kind %s name %q", ae.Kind, ae.Name, ae.Message, kind, name)
	}
}

func assertNoTx(t *testing.T, rec *recorder) {
	t.Helper()
	if rec.txBegins != 0 {
		t.Fatalf("txBegins = %d, want 0", rec.txBegins)
	}
}

func assertRolledBack(t *testing.T, rec *recorder) {
	t.Helper()
	if rec.txRollbacks != 1 || rec.txCommits != 0 {
		t.Fatalf("rollbacks=%d commits=%d, want 1/0", rec.txRollbacks, rec.txCommits)
	}
}

func TestExport(t *testing.T) {
	now := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	ownerPrefix := []string{"market.Export", "favorite.FindFavoriteIDs", "market.CountUserListings", "marketSlot.GetTotal"}

	t.Run("empty list stays nil with owner slots", func(t *testing.T) {
		f := newFixture()
		f.markets.used = 2
		resp, err := f.usecase.Export(context.Background(), 7)
		if err != nil {
			t.Fatalf("Export: %v", err)
		}
		if resp.MarketList != nil {
			t.Fatalf("MarketList = %#v, want nil", resp.MarketList)
		}
		if resp.MarketSlotsUsed != 2 || resp.MarketSlotsTotal != 10 || resp.MarketExpansionCost == nil || *resp.MarketExpansionCost != 500 {
			t.Fatalf("owner fields = used %d total %d cost %v, want 2/10/500", resp.MarketSlotsUsed, resp.MarketSlotsTotal, resp.MarketExpansionCost)
		}
		if !reflect.DeepEqual(f.favorites.findCalls, []uint{7}) {
			t.Fatalf("favorite find calls = %v, want [7]", f.favorites.findCalls)
		}
		assertCalls(t, f.rec.calls, ownerPrefix...)
	})

	t.Run("expanded owner has nil expansion cost", func(t *testing.T) {
		f := newFixture()
		f.slots.total = 20
		resp, err := f.usecase.Export(context.Background(), 7)
		if err != nil {
			t.Fatalf("Export: %v", err)
		}
		if resp.MarketSlotsTotal != 20 || resp.MarketExpansionCost != nil {
			t.Fatalf("total=%d cost=%v, want 20/nil", resp.MarketSlotsTotal, resp.MarketExpansionCost)
		}
	})

	t.Run("rows carry meta and requester favorites", func(t *testing.T) {
		f := newFixture()
		var logo o.LogoGrid
		logo[0][0] = "#7c5cff"
		f.markets.list = []marketdomain.Market{
			{ID: 1, UserID: 0, MaterialID: 10, Amount: 5, DateTime: now},
			{ID: 2, UserID: 20, MaterialID: 11, Amount: 3, DateTime: now},
		}
		f.markets.used = 2
		f.favorites.favorites[11] = true
		f.users.usernames[20] = "alice"
		f.materials.names[10], f.materials.prices[10] = "water", 5
		f.materials.names[11], f.materials.prices[11] = "mud", 100
		f.materials.materials[10] = materialdomain.Material{ID: 10, Price: 5, Type: "liquid", Logo: logo, SoldCount: 4}
		f.materials.materials[11] = materialdomain.Material{ID: 11, Price: 100, Type: "solid", Logo: logo, SoldCount: 12}

		resp, err := f.usecase.Export(context.Background(), 7)
		if err != nil {
			t.Fatalf("Export: %v", err)
		}
		want := []dto.MarketResponse{
			{ID: 1, UserID: 0, MaterialID: 10, Username: "", MaterialName: "water", Amount: 5, Price: 5, DateTime: now,
				MaterialMeta: o.MaterialMeta{MaterialType: "liquid", MaterialLogo: &logo, Favorite: false, SoldCount: 4, MaterialPrice: 5}},
			{ID: 2, UserID: 20, MaterialID: 11, Username: "alice", MaterialName: "mud", Amount: 3, Price: 100, DateTime: now,
				MaterialMeta: o.MaterialMeta{MaterialType: "solid", MaterialLogo: &logo, Favorite: true, SoldCount: 12, MaterialPrice: 100}},
		}
		if !reflect.DeepEqual(resp.MarketList, want) {
			t.Fatalf("MarketList = %+v, want %+v", resp.MarketList, want)
		}
		if resp.MarketSlotsUsed != 2 || resp.MarketSlotsTotal != 10 {
			t.Fatalf("owner fields = %d/%d, want 2/10", resp.MarketSlotsUsed, resp.MarketSlotsTotal)
		}
		assertCalls(t, f.rec.calls, append(ownerPrefix,
			"material.FindNameByID", "material.FindPriceByID", "material.FindByID",
			"user.FindUsernameByID", "material.FindNameByID", "material.FindPriceByID", "material.FindByID")...)
		if !reflect.DeepEqual(f.favorites.findCalls, []uint{7}) {
			t.Fatalf("favorite map requested %v, want once for requester 7", f.favorites.findCalls)
		}
	})

	t.Run("errors propagate", func(t *testing.T) {
		boom := errors.New("boom")
		withUserRow := []marketdomain.Market{{ID: 1, UserID: 20, MaterialID: 10}}
		withAdminRow := []marketdomain.Market{{ID: 1, UserID: 0, MaterialID: 10}}
		cases := []struct {
			name  string
			setup func(*fixture)
			calls []string
		}{
			{"market export", func(f *fixture) { f.markets.exportErr = boom }, []string{"market.Export"}},
			{"favorites", func(f *fixture) { f.favorites.findErr = boom }, ownerPrefix[:2]},
			{"listings count", func(f *fixture) { f.markets.countErr = boom }, ownerPrefix[:3]},
			{"slots total", func(f *fixture) { f.slots.totalErr = boom }, ownerPrefix},
			{"username", func(f *fixture) {
				f.markets.list = withUserRow
				f.users.usernameErr = boom
			}, append(append([]string{}, ownerPrefix...), "user.FindUsernameByID")},
			{"material name", func(f *fixture) {
				f.markets.list = withAdminRow
				f.materials.nameErr = boom
			}, append(append([]string{}, ownerPrefix...), "material.FindNameByID")},
			{"material price", func(f *fixture) {
				f.markets.list = withAdminRow
				f.materials.priceErr = boom
			}, append(append([]string{}, ownerPrefix...), "material.FindNameByID", "material.FindPriceByID")},
			{"material meta", func(f *fixture) {
				f.markets.list = withAdminRow
				f.materials.findErr = boom
			}, append(append([]string{}, ownerPrefix...), "material.FindNameByID", "material.FindPriceByID", "material.FindByID")},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				f := newFixture()
				tc.setup(f)
				resp, err := f.usecase.Export(context.Background(), 7)
				if err != boom {
					t.Fatalf("err = %v, want propagated boom", err)
				}
				if resp.MarketList != nil || resp.MarketSlotsUsed != 0 || resp.MarketExpansionCost != nil {
					t.Fatalf("resp = %+v, want zero response", resp)
				}
				assertCalls(t, f.rec.calls, tc.calls...)
			})
		}
	})
}

func TestBuyValidationOrder(t *testing.T) {
	cases := []struct {
		name     string
		marketID uint
		amount   int
		wantErr  string
	}{
		{"zero market id with zero amount", 0, 0, lang.ErrorInvalidMarketID},
		{"zero market id beats invalid amount", 0, -5, lang.ErrorInvalidMarketID},
		{"zero amount", 1, 0, lang.ErrorInvalidMarketAmount},
		{"negative amount", 1, -1, lang.ErrorInvalidMarketAmount},
		{"above max amount", 1, 11, lang.ErrorInvalidMarketAmount},
		{"far above max amount", 1, 1_000_001, lang.ErrorInvalidMarketAmount},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			_, err := f.usecase.Buy(context.Background(), dto.BuyRequest{MarketID: tc.marketID, Amount: tc.amount}, 7)
			assertAppErr(t, err, apperr.KindBadRequest, tc.wantErr)
			assertCalls(t, f.rec.calls)
			assertNoTx(t, f.rec)
		})
	}
}

func TestBuyChecksBeforeTransaction(t *testing.T) {
	marketNotFound := apperr.NotFound(lang.ErrorMarketNotFound, lang.MessageMarketNotFound)
	materialNotFound := apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
	listed := func(userID uint, amount int) marketdomain.Market {
		return marketdomain.Market{ID: 10, UserID: userID, MaterialID: 2, Amount: amount}
	}
	cases := []struct {
		name    string
		setup   func(*fixture)
		amount  int
		kind    apperr.Kind
		errName string
		sameErr error
		calls   []string
	}{
		{"market not found", func(f *fixture) { f.markets.findErr = marketNotFound },
			1, apperr.KindNotFound, lang.ErrorMarketNotFound, marketNotFound, []string{"market.FindByID"}},
		{"max amount passes validation", func(f *fixture) { f.markets.findErr = marketNotFound },
			10, apperr.KindNotFound, lang.ErrorMarketNotFound, nil, []string{"market.FindByID"}},
		{"self buy beats insufficient listing amount", func(f *fixture) { f.markets.market = listed(7, 1) },
			5, apperr.KindConflict, lang.ErrorCannotBuyOwnItem, nil, []string{"market.FindByID"}},
		{"amount above listing amount", func(f *fixture) { f.markets.market = listed(9, 2) },
			3, apperr.KindConflict, lang.ErrorInsufficientItems, nil, []string{"market.FindByID"}},
		{"material not found", func(f *fixture) {
			f.markets.market = listed(0, 5)
			f.materials.findErr = materialNotFound
		}, 1, apperr.KindNotFound, lang.ErrorMaterialNotFound, materialNotFound, []string{"market.FindByID", "material.FindByID"}},
		{"cost overflow is insufficient balance", func(f *fixture) {
			f.markets.market = listed(0, 10)
			f.materials.materials[2] = materialdomain.Material{ID: 2, Price: math.MaxInt}
		}, 2, apperr.KindConflict, lang.ErrorInsufficientBalance, nil, []string{"market.FindByID", "material.FindByID"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			tc.setup(f)
			_, err := f.usecase.Buy(context.Background(), dto.BuyRequest{MarketID: 10, Amount: tc.amount}, 7)
			assertAppErr(t, err, tc.kind, tc.errName)
			if tc.sameErr != nil && err != tc.sameErr {
				t.Fatalf("err = %v, want propagated error identity", err)
			}
			assertCalls(t, f.rec.calls, tc.calls...)
			assertNoTx(t, f.rec)
		})
	}
}

func TestBuyTransactionSuccess(t *testing.T) {
	t.Run("admin listing sold out: no seller side effects, no robot event", func(t *testing.T) {
		f := newFixture()
		f.markets.market = marketdomain.Market{ID: 7, UserID: 0, MaterialID: 3, Amount: 2}
		f.markets.takeOut = true
		f.materials.materials[3] = materialdomain.Material{ID: 3, UserID: 0, Price: 10, MixTime: 5}
		f.materials.soldCounts[3] = 12
		f.favorites.isFavorite = true

		resp, err := f.usecase.Buy(context.Background(), dto.BuyRequest{MarketID: 7, Amount: 2}, 7)
		if err != nil {
			t.Fatalf("Buy: %v", err)
		}
		want := dto.BuyResponse{
			MessageResponse: o.MessageResponse{Message: lang.MessageBuySuccessfully},
			MaterialID:      3,
			Amount:          2,
			SoldCount:       12,
			Favorite:        true,
		}
		if !reflect.DeepEqual(resp, want) {
			t.Fatalf("resp = %+v, want %+v", resp, want)
		}
		assertCalls(t, f.rec.calls,
			"market.FindByID", "material.FindByID", "tx.WithTx",
			"market.Take", "user.DebitBalance", "inventory.AddToSlots",
			"material.IncrementSoldCount", "material.FindSoldCountByID",
			"favorite.IsFavorite", "tx.Commit")
		if !reflect.DeepEqual(f.markets.takes, []takeCall{{7, 2}}) {
			t.Fatalf("takes = %+v", f.markets.takes)
		}
		if !reflect.DeepEqual(f.users.debits, []balanceCall{{7, 20}}) {
			t.Fatalf("debits = %+v", f.users.debits)
		}
		if len(f.users.credits) != 0 || len(f.users.userFinds) != 0 || len(f.users.updates) != 0 {
			t.Fatalf("admin listing touched users: credits=%+v finds=%v updates=%+v", f.users.credits, f.users.userFinds, f.users.updates)
		}
		if !reflect.DeepEqual(f.materials.increments, []incrementCall{{3, 2}}) {
			t.Fatalf("increments = %+v", f.materials.increments)
		}
		if !reflect.DeepEqual(f.materials.soldCountRead, []uint{3}) {
			t.Fatalf("sold count reads = %v, want [3]", f.materials.soldCountRead)
		}
		if len(f.robots.events) != 0 {
			t.Fatalf("robot events = %+v, want none for admin listing", f.robots.events)
		}
		if !reflect.DeepEqual(f.favorites.isCalls, []favCall{{7, 3}}) {
			t.Fatalf("favorite checks = %+v, want buyer 7 material 3", f.favorites.isCalls)
		}
		if len(f.inventory.adds) != 1 {
			t.Fatalf("inventory adds = %+v, want 1", f.inventory.adds)
		}
		if add := f.inventory.adds[0]; add.userID != 7 || add.materialID != 3 || add.amount != 2 || add.now.IsZero() {
			t.Fatalf("inventory add = %+v", add)
		}
	})

	t.Run("player listing partial: seller credited once, no seller or discoverer XP, no robot event", func(t *testing.T) {
		const sellerID, discovererID, buyerID = uint(20), uint(30), uint(40)
		f := newFixture()
		f.markets.market = marketdomain.Market{ID: 9, UserID: sellerID, MaterialID: 5, Amount: 4}
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: discovererID, Price: 100, MixTime: 30}
		f.materials.soldCounts[5] = 8
		f.users.users[sellerID] = userdomain.User{ID: sellerID, Level: 1}
		f.users.users[discovererID] = userdomain.User{ID: discovererID, Level: 1}
		// Player-to-player buys must never read or update user rows for XP.
		f.users.findErr = errors.New("user FindByID must not be called on player buy")
		f.users.updateErr = errors.New("user UpdateLevelXPByID must not be called on player buy")

		resp, err := f.usecase.Buy(context.Background(), dto.BuyRequest{MarketID: 9, Amount: 2}, buyerID)
		if err != nil {
			t.Fatalf("Buy: %v", err)
		}
		if resp.Message != lang.MessageBuySuccessfully || resp.MaterialID != 5 || resp.Amount != 2 || resp.SoldCount != 8 || resp.Favorite {
			t.Fatalf("resp = %+v", resp)
		}
		assertCalls(t, f.rec.calls,
			"market.FindByID", "material.FindByID", "tx.WithTx", "market.Take", "user.DebitBalance",
			"user.CreditBalance", "inventory.AddToSlots",
			"material.IncrementSoldCount", "material.FindSoldCountByID",
			"favorite.IsFavorite", "tx.Commit")
		if !reflect.DeepEqual(f.users.debits, []balanceCall{{buyerID, 200}}) {
			t.Fatalf("debits = %+v", f.users.debits)
		}
		if !reflect.DeepEqual(f.users.credits, []balanceCall{{sellerID, 200}}) {
			t.Fatalf("credits = %+v", f.users.credits)
		}
		if len(f.users.userFinds) != 0 {
			t.Fatalf("userFinds = %v, want none (no XP lookup on player buy)", f.users.userFinds)
		}
		if len(f.users.updates) != 0 {
			t.Fatalf("updates = %+v, want none (no XP update on player buy)", f.users.updates)
		}
		if got := f.users.users[sellerID]; got.XP != 0 || got.Level != 1 {
			t.Fatalf("seller = %+v, want unchanged XP 0 level 1", got)
		}
		if got := f.users.users[discovererID]; got.XP != 0 || got.Level != 1 {
			t.Fatalf("discoverer = %+v, want unchanged XP 0 level 1", got)
		}
		if len(f.robots.events) != 0 {
			t.Fatalf("robot events = %+v, want none for partial sale", f.robots.events)
		}
	})

	t.Run("player listing sold out creates one robot event with shared timestamp and no XP", func(t *testing.T) {
		const sellerID, discovererID, buyerID = uint(20), uint(33), uint(40)
		f := newFixture()
		f.markets.market = marketdomain.Market{ID: 9, UserID: sellerID, MaterialID: 5, Amount: 2}
		f.markets.takeOut = true
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: discovererID, Price: 100, MixTime: 30}
		f.materials.soldCounts[5] = 14
		f.users.users[sellerID] = userdomain.User{ID: sellerID, Level: 1}
		f.users.users[discovererID] = userdomain.User{ID: discovererID, Level: 1}
		f.users.findErr = errors.New("user FindByID must not be called on player buy")
		f.users.updateErr = errors.New("user UpdateLevelXPByID must not be called on player buy")
		f.favorites.isFavorite = true

		resp, err := f.usecase.Buy(context.Background(), dto.BuyRequest{MarketID: 9, Amount: 2}, buyerID)
		if err != nil {
			t.Fatalf("Buy: %v", err)
		}
		if resp.SoldCount != 14 || !resp.Favorite {
			t.Fatalf("resp = %+v, want sold_count=14 favorite=true", resp)
		}
		assertCalls(t, f.rec.calls,
			"market.FindByID", "material.FindByID", "tx.WithTx", "market.Take", "user.DebitBalance",
			"user.CreditBalance", "inventory.AddToSlots", "material.IncrementSoldCount", "material.FindSoldCountByID",
			"robot.Create", "favorite.IsFavorite", "tx.Commit")
		if !reflect.DeepEqual(f.users.credits, []balanceCall{{sellerID, 200}}) {
			t.Fatalf("credits = %+v, want seller credited 200", f.users.credits)
		}
		if len(f.users.userFinds) != 0 || len(f.users.updates) != 0 {
			t.Fatalf("userFinds=%v updates=%+v, want none on player buy", f.users.userFinds, f.users.updates)
		}
		if got := f.users.users[sellerID]; got.XP != 0 || got.Level != 1 {
			t.Fatalf("seller = %+v, want unchanged XP 0 level 1", got)
		}
		if got := f.users.users[discovererID]; got.XP != 0 || got.Level != 1 {
			t.Fatalf("discoverer = %+v, want unchanged XP 0 level 1", got)
		}
		if len(f.robots.events) != 1 {
			t.Fatalf("robot events = %+v, want exactly 1", f.robots.events)
		}
		ev := f.robots.events[0]
		if ev.UserID != sellerID || ev.MaterialID != 5 || ev.MarketID != 9 || ev.Amount != 2 || ev.Price != 100 {
			t.Fatalf("robot event = %+v", ev)
		}
		if len(f.inventory.adds) != 1 || !ev.CreatedAt.Equal(f.inventory.adds[0].now) {
			t.Fatalf("event CreatedAt = %v, want AddToSlots timestamp", ev.CreatedAt)
		}
	})

	t.Run("player listing with huge mix_time succeeds without XP overflow", func(t *testing.T) {
		const sellerID, discovererID, buyerID = uint(20), uint(30), uint(40)
		f := newFixture()
		f.markets.market = marketdomain.Market{ID: 9, UserID: sellerID, MaterialID: 5, Amount: 5}
		f.markets.takeOut = true
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: discovererID, Price: 1, MixTime: math.MaxInt - 10}
		f.materials.soldCounts[5] = 4
		f.users.users[sellerID] = userdomain.User{ID: sellerID, Level: 1}
		f.users.users[discovererID] = userdomain.User{ID: discovererID, Level: 1}
		f.users.findErr = errors.New("user FindByID must not be called on player buy")
		f.users.updateErr = errors.New("user UpdateLevelXPByID must not be called on player buy")

		resp, err := f.usecase.Buy(context.Background(), dto.BuyRequest{MarketID: 9, Amount: 2}, buyerID)
		if err != nil {
			t.Fatalf("Buy: %v", err)
		}
		if resp.MaterialID != 5 || resp.Amount != 2 || resp.SoldCount != 4 {
			t.Fatalf("resp = %+v, want material 5 amount 2 sold 4", resp)
		}
		assertCalls(t, f.rec.calls,
			"market.FindByID", "material.FindByID", "tx.WithTx", "market.Take", "user.DebitBalance",
			"user.CreditBalance", "inventory.AddToSlots", "material.IncrementSoldCount", "material.FindSoldCountByID",
			"robot.Create", "favorite.IsFavorite", "tx.Commit")
		if !reflect.DeepEqual(f.users.credits, []balanceCall{{sellerID, 2}}) {
			t.Fatalf("credits = %+v, want seller credited 2", f.users.credits)
		}
		if len(f.users.userFinds) != 0 || len(f.users.updates) != 0 {
			t.Fatalf("userFinds=%v updates=%+v, want none on player buy", f.users.userFinds, f.users.updates)
		}
		if got := f.users.users[sellerID]; got.XP != 0 || got.Level != 1 {
			t.Fatalf("seller = %+v, want unchanged XP 0 level 1", got)
		}
		if got := f.users.users[discovererID]; got.XP != 0 || got.Level != 1 {
			t.Fatalf("discoverer = %+v, want unchanged XP 0 level 1", got)
		}
	})
}

func TestBuyTransactionErrors(t *testing.T) {
	sellerListing := func(f *fixture) {
		f.markets.market = marketdomain.Market{ID: 1, UserID: 20, MaterialID: 2, Amount: 5}
		f.materials.materials[2] = materialdomain.Material{ID: 2, UserID: 30, Price: 10}
		f.users.users[20] = userdomain.User{ID: 20, Level: 1}
		f.users.users[30] = userdomain.User{ID: 30, Level: 1}
	}
	adminListing := func(f *fixture) {
		f.markets.market = marketdomain.Market{ID: 1, UserID: 0, MaterialID: 2, Amount: 5}
		f.materials.materials[2] = materialdomain.Material{ID: 2, Price: 10}
	}
	prefix := []string{"market.FindByID", "material.FindByID", "tx.WithTx", "market.Take"}
	sellerSteps := []string{"user.DebitBalance", "user.CreditBalance", "inventory.AddToSlots"}
	cases := []struct {
		name          string
		setup         func(*fixture)
		kind          apperr.Kind
		errName       string
		rest          []string
		wantDebits    int
		wantCredits   int
		wantSoldReads int
	}{
		{
			"take conflict does not debit",
			func(f *fixture) {
				adminListing(f)
				f.markets.takeErr = apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
			},
			apperr.KindConflict, lang.ErrorInsufficientItems, []string{"tx.Rollback"}, 0, 0, 0,
		},
		{
			"debit conflict rolls back take",
			func(f *fixture) {
				sellerListing(f)
				f.users.debitErr = apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
			},
			apperr.KindConflict, lang.ErrorInsufficientBalance,
			[]string{"user.DebitBalance", "tx.Rollback"}, 0, 0, 0,
		},
		{
			"add to slots inventory full rolls back seller, sold count and robot event",
			func(f *fixture) {
				sellerListing(f)
				f.markets.takeOut = true
				f.inventory.addErr = apperr.Conflict(lang.ErrorInventoryFull, lang.MessageInventoryFull)
			},
			apperr.KindConflict, lang.ErrorInventoryFull,
			append(append([]string{}, sellerSteps...), "tx.Rollback"), 1, 1, 0,
		},
		{
			"increment sold count error rolls back",
			func(f *fixture) {
				sellerListing(f)
				f.materials.incrementErr = apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
			},
			apperr.KindNotFound, lang.ErrorMaterialNotFound,
			append(append([]string{}, sellerSteps...), "material.IncrementSoldCount", "tx.Rollback"), 1, 1, 0,
		},
		{
			"sold count read error rolls back",
			func(f *fixture) {
				sellerListing(f)
				f.markets.takeOut = true
				f.materials.soldCountErr = apperr.Internal(errors.New("read failed"))
			},
			apperr.KindInternal, lang.ErrorUnexpected,
			append(append([]string{}, sellerSteps...), "material.IncrementSoldCount", "material.FindSoldCountByID", "tx.Rollback"), 1, 1, 1,
		},
		{
			"robot event error rolls back",
			func(f *fixture) {
				sellerListing(f)
				f.markets.takeOut = true
				f.robots.createErr = apperr.Internal(errors.New("insert failed"))
			},
			apperr.KindInternal, lang.ErrorUnexpected,
			append(append([]string{}, sellerSteps...), "material.IncrementSoldCount", "material.FindSoldCountByID", "robot.Create", "tx.Rollback"), 1, 1, 1,
		},
		{
			"favorite read error rolls back",
			func(f *fixture) {
				sellerListing(f)
				f.favorites.isErr = apperr.Internal(errors.New("fav failed"))
			},
			apperr.KindInternal, lang.ErrorUnexpected,
			append(append([]string{}, sellerSteps...), "material.IncrementSoldCount", "material.FindSoldCountByID", "favorite.IsFavorite", "tx.Rollback"), 1, 1, 1,
		},
		{
			"seller credit error rolls back before inventory",
			func(f *fixture) {
				sellerListing(f)
				f.users.creditErr = apperr.Internal(errors.New("credit failed"))
			},
			apperr.KindInternal, lang.ErrorUnexpected,
			[]string{"user.DebitBalance", "user.CreditBalance", "tx.Rollback"}, 1, 0, 0,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			tc.setup(f)
			amount := 1
			_, err := f.usecase.Buy(context.Background(), dto.BuyRequest{MarketID: 1, Amount: amount}, 7)
			assertAppErr(t, err, tc.kind, tc.errName)
			wantCalls := append(append([]string{}, prefix...), tc.rest...)
			assertCalls(t, f.rec.calls, wantCalls...)
			if len(f.users.debits) != tc.wantDebits || len(f.users.credits) != tc.wantCredits {
				t.Fatalf("debits=%d credits=%d, want %d/%d", len(f.users.debits), len(f.users.credits), tc.wantDebits, tc.wantCredits)
			}
			if len(f.materials.soldCountRead) != tc.wantSoldReads {
				t.Fatalf("sold count reads = %d, want %d", len(f.materials.soldCountRead), tc.wantSoldReads)
			}
			wantFavChecks := 0
			if tc.name == "favorite read error rolls back" {
				wantFavChecks = 1
			}
			if len(f.robots.events) != 0 || len(f.favorites.isCalls) != wantFavChecks {
				t.Fatalf("events=%+v favoriteChecks=%+v, want none and %d check(s)", f.robots.events, f.favorites.isCalls, wantFavChecks)
			}
			assertRolledBack(t, f.rec)
		})
	}
}

func TestSetForSellValidation(t *testing.T) {
	notFound := apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
	cases := []struct {
		name       string
		materialID uint
		amount     int
		findErr    error
		wantKind   apperr.Kind
		wantName   string
		wantCalls  []string
	}{
		{"zero material id with zero amount", 0, 0, nil, apperr.KindBadRequest, lang.ErrorInvalidMaterialID, nil},
		{"zero material id beats invalid amount", 0, -5, nil, apperr.KindBadRequest, lang.ErrorInvalidMaterialID, nil},
		{"zero amount", 1, 0, nil, apperr.KindBadRequest, lang.ErrorInvalidMarketAmount, nil},
		{"negative amount", 1, -1, nil, apperr.KindBadRequest, lang.ErrorInvalidMarketAmount, nil},
		{"amount above max", 1, 11, nil, apperr.KindBadRequest, lang.ErrorInvalidMarketAmount, nil},
		{"material not found", 9, 5, notFound, apperr.KindNotFound, lang.ErrorMaterialNotFound, []string{"material.FindByID"}},
		{"max amount passes validation", 1, 10, notFound, apperr.KindNotFound, lang.ErrorMaterialNotFound, []string{"material.FindByID"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			if tc.findErr != nil {
				f.materials.findErr = tc.findErr
			}
			_, err := f.usecase.SetForSell(context.Background(), dto.SetForSellRequest{MaterialID: tc.materialID, Amount: tc.amount}, 7)
			assertAppErr(t, err, tc.wantKind, tc.wantName)
			if tc.findErr != nil && err != tc.findErr {
				t.Fatalf("err = %v, want propagated error identity", err)
			}
			assertCalls(t, f.rec.calls, tc.wantCalls...)
			assertNoTx(t, f.rec)
		})
	}
}

func TestSetForSellSuccessUsesOwnerSlotTotal(t *testing.T) {
	cases := []struct {
		name  string
		total int
	}{{"base slots 10", 10}, {"expanded slots 20", 20}}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.slots.total = tc.total
			f.materials.materials[4] = materialdomain.Material{ID: 4, Name: "mud", Price: 100}

			before := time.Now()
			resp, err := f.usecase.SetForSell(context.Background(), dto.SetForSellRequest{MaterialID: 4, Amount: 3}, 7)
			after := time.Now()
			if err != nil {
				t.Fatalf("SetForSell: %v", err)
			}
			if resp.Message != lang.MessageSetForSellSuccessfully {
				t.Fatalf("Message = %q, want %q", resp.Message, lang.MessageSetForSellSuccessfully)
			}
			assertCalls(t, f.rec.calls,
				"material.FindByID", "tx.WithTx", "inventory.ConsumeFromSlots",
				"marketSlot.GetTotal", "market.AddOrIncreaseCapped", "tx.Commit")
			if !reflect.DeepEqual(f.inventory.consumes, []consumeCall{{7, 4, 3}}) {
				t.Fatalf("consumes = %+v", f.inventory.consumes)
			}
			if len(f.markets.cappeds) != 1 {
				t.Fatalf("capped calls = %+v, want 1", f.markets.cappeds)
			}
			c := f.markets.cappeds[0]
			if c.userID != 7 || c.materialID != 4 || c.amount != 3 || c.maxListed != 10 || c.maxList != tc.total || c.now.IsZero() {
				t.Fatalf("capped call = %+v, want maxListed=10 maxListings=%d", c, tc.total)
			}
			if c.now.Before(before) || c.now.After(after) {
				t.Fatalf("capped now = %v, want within [%v, %v]", c.now, before, after)
			}
			// The Workshop timer is now + WorkshopBuyDelaySeconds (20s).
			wantDue := c.now.Add(time.Duration(gameconfig.WorkshopBuyDelaySeconds) * time.Second)
			if !c.npcBuyAt.Equal(wantDue) {
				t.Fatalf("capped npcBuyAt = %v, want %v (now + %ds)", c.npcBuyAt, wantDue, gameconfig.WorkshopBuyDelaySeconds)
			}
			if got := c.npcBuyAt.Sub(c.now); got != 20*time.Second {
				t.Fatalf("npcBuyAt - now = %v, want 20s", got)
			}
			if !reflect.DeepEqual(f.slots.totals, []uint{7}) {
				t.Fatalf("slot total reads = %v, want [7]", f.slots.totals)
			}
		})
	}
}

func TestSetForSellTransactionErrors(t *testing.T) {
	cases := []struct {
		name    string
		setup   func(*fixture)
		kind    apperr.Kind
		errName string
		calls   []string
	}{
		{
			"consume conflict rolls back without listing",
			func(f *fixture) {
				f.inventory.consumeErr = apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
			},
			apperr.KindConflict, lang.ErrorInsufficientItems,
			[]string{"material.FindByID", "tx.WithTx", "inventory.ConsumeFromSlots", "tx.Rollback"},
		},
		{
			"slot total read error rolls back consume",
			func(f *fixture) { f.slots.totalErr = apperr.Internal(errors.New("read failed")) },
			apperr.KindInternal, lang.ErrorUnexpected,
			[]string{"material.FindByID", "tx.WithTx", "inventory.ConsumeFromSlots", "marketSlot.GetTotal", "tx.Rollback"},
		},
		{
			"listing limit reached rolls back consume",
			func(f *fixture) {
				f.markets.cappedErr = apperr.Conflict(lang.ErrorListingLimitReached, lang.MessageListingLimitReached)
			},
			apperr.KindConflict, lang.ErrorListingLimitReached,
			[]string{"material.FindByID", "tx.WithTx", "inventory.ConsumeFromSlots", "marketSlot.GetTotal", "market.AddOrIncreaseCapped", "tx.Rollback"},
		},
		{
			"market spaces full rolls back consume",
			func(f *fixture) {
				f.markets.cappedErr = apperr.Conflict(lang.ErrorMarketSlotsFull, lang.MessageMarketSlotsFull)
			},
			apperr.KindConflict, lang.ErrorMarketSlotsFull,
			[]string{"material.FindByID", "tx.WithTx", "inventory.ConsumeFromSlots", "marketSlot.GetTotal", "market.AddOrIncreaseCapped", "tx.Rollback"},
		},
		{
			"listing write error rolls back consume",
			func(f *fixture) { f.markets.cappedErr = apperr.Internal(errors.New("insert failed")) },
			apperr.KindInternal, lang.ErrorUnexpected,
			[]string{"material.FindByID", "tx.WithTx", "inventory.ConsumeFromSlots", "marketSlot.GetTotal", "market.AddOrIncreaseCapped", "tx.Rollback"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.materials.materials[4] = materialdomain.Material{ID: 4}
			tc.setup(f)
			_, err := f.usecase.SetForSell(context.Background(), dto.SetForSellRequest{MaterialID: 4, Amount: 3}, 7)
			assertAppErr(t, err, tc.kind, tc.errName)
			assertCalls(t, f.rec.calls, tc.calls...)
			if !reflect.DeepEqual(f.inventory.consumes, []consumeCall{{7, 4, 3}}) {
				t.Fatalf("consumes = %+v", f.inventory.consumes)
			}
			if tc.name == "consume conflict rolls back without listing" || tc.name == "slot total read error rolls back consume" {
				if len(f.markets.cappeds) != 0 {
					t.Fatalf("capped calls = %+v, want none", f.markets.cappeds)
				}
			}
			assertRolledBack(t, f.rec)
		})
	}
}

func TestExpandSuccess(t *testing.T) {
	f := newFixture()
	f.users.users[7] = userdomain.User{ID: 7, Balance: 120}
	f.markets.used = 2

	resp, err := f.usecase.Expand(context.Background(), 7)
	if err != nil {
		t.Fatalf("Expand: %v", err)
	}
	want := dto.ExpandResponse{
		MessageResponse:  o.MessageResponse{Message: lang.MessageMarketExpandedSuccessfully},
		MarketSlotsUsed:  2,
		MarketSlotsTotal: 20,
		Cost:             500,
		Balance:          120,
	}
	if !reflect.DeepEqual(resp, want) {
		t.Fatalf("resp = %+v, want %+v", resp, want)
	}
	assertCalls(t, f.rec.calls,
		"tx.WithTx", "marketSlot.EnsureRow", "marketSlot.GetTotal", "user.DebitBalance",
		"marketSlot.Expand", "user.FindByID", "market.CountUserListings", "tx.Commit")
	if !reflect.DeepEqual(f.slots.ensures, []uint{7}) || !reflect.DeepEqual(f.slots.expands, []uint{7}) {
		t.Fatalf("ensures=%v expands=%v, want [7] each", f.slots.ensures, f.slots.expands)
	}
	if !reflect.DeepEqual(f.users.debits, []balanceCall{{7, 500}}) {
		t.Fatalf("debits = %+v, want 500 once", f.users.debits)
	}
	if !reflect.DeepEqual(f.markets.countCalls, []uint{7}) {
		t.Fatalf("listing counts = %v, want [7]", f.markets.countCalls)
	}
}

func TestExpandErrors(t *testing.T) {
	boom := errors.New("boom")
	cases := []struct {
		name    string
		setup   func(*fixture)
		kind    apperr.Kind
		errName string
		sameErr error
		calls   []string
	}{
		{
			"already expanded checks before balance",
			func(f *fixture) { f.slots.total = 20 },
			apperr.KindConflict, lang.ErrorMarketAlreadyExpanded, nil,
			[]string{"tx.WithTx", "marketSlot.EnsureRow", "marketSlot.GetTotal", "tx.Rollback"},
		},
		{
			"insufficient balance conflicts before expand",
			func(f *fixture) {
				f.users.debitErr = apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
			},
			apperr.KindConflict, lang.ErrorInsufficientBalance, nil,
			[]string{"tx.WithTx", "marketSlot.EnsureRow", "marketSlot.GetTotal", "user.DebitBalance", "tx.Rollback"},
		},
		{
			"defensive expand conflict rolls back debit",
			func(f *fixture) {
				f.slots.expandErr = apperr.Conflict(lang.ErrorMarketAlreadyExpanded, lang.MessageMarketAlreadyExpanded)
			},
			apperr.KindConflict, lang.ErrorMarketAlreadyExpanded, nil,
			[]string{"tx.WithTx", "marketSlot.EnsureRow", "marketSlot.GetTotal", "user.DebitBalance", "marketSlot.Expand", "tx.Rollback"},
		},
		{
			"ensure row error propagates",
			func(f *fixture) { f.slots.ensureErr = boom },
			apperr.KindInternal, lang.ErrorUnexpected, boom,
			[]string{"tx.WithTx", "marketSlot.EnsureRow", "tx.Rollback"},
		},
		{
			"slot total error propagates",
			func(f *fixture) { f.slots.totalErr = boom },
			apperr.KindInternal, lang.ErrorUnexpected, boom,
			[]string{"tx.WithTx", "marketSlot.EnsureRow", "marketSlot.GetTotal", "tx.Rollback"},
		},
		{
			"balance read error propagates",
			func(f *fixture) { f.users.findErr = boom },
			apperr.KindInternal, lang.ErrorUnexpected, boom,
			[]string{"tx.WithTx", "marketSlot.EnsureRow", "marketSlot.GetTotal", "user.DebitBalance", "marketSlot.Expand", "user.FindByID", "tx.Rollback"},
		},
		{
			"listing count error propagates",
			func(f *fixture) { f.markets.countErr = boom },
			apperr.KindInternal, lang.ErrorUnexpected, boom,
			[]string{"tx.WithTx", "marketSlot.EnsureRow", "marketSlot.GetTotal", "user.DebitBalance", "marketSlot.Expand", "user.FindByID", "market.CountUserListings", "tx.Rollback"},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.users.users[7] = userdomain.User{ID: 7, Balance: 2000}
			tc.setup(f)
			resp, err := f.usecase.Expand(context.Background(), 7)
			assertAppErr(t, err, tc.kind, tc.errName)
			if tc.sameErr != nil && err != tc.sameErr {
				t.Fatalf("err = %v, want propagated error identity", err)
			}
			if !reflect.DeepEqual(resp, dto.ExpandResponse{}) {
				t.Fatalf("resp = %+v, want zero", resp)
			}
			assertCalls(t, f.rec.calls, tc.calls...)
			assertRolledBack(t, f.rec)
		})
	}
}

// --- Workshop NPC buyout settlement -----------------------------------------

func workshopListing(id, sellerID, materialID uint, amount int, due time.Time) marketdomain.Market {
	return marketdomain.Market{
		ID:         id,
		UserID:     sellerID,
		MaterialID: materialID,
		Amount:     amount,
		NPCBuyAt:   &due,
	}
}

// useDue registers listings as both the due query result and the per-id
// re-read result, with Take reporting soldOut for every listing.
func useDue(f *fixture, listings ...marketdomain.Market) {
	f.markets.due = listings
	f.markets.byID = make(map[uint]marketdomain.Market, len(listings))
	f.markets.takeOuts = make(map[uint]bool, len(listings))
	for _, l := range listings {
		f.markets.byID[l.ID] = l
		f.markets.takeOuts[l.ID] = true
	}
}

func TestSettleWorkshopBuysSuccess(t *testing.T) {
	t.Run("seller and discoverer differ: credit, both XP, sold count, robot event, no buyer mutation", func(t *testing.T) {
		const sellerID, discovererID = uint(20), uint(30)
		f := newFixture()
		now := time.Now()
		due := now.Add(-time.Second)
		listing := workshopListing(10, sellerID, 5, 3, due)
		useDue(f, listing)
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: discovererID, Price: 100, MixTime: 30}
		f.users.users[sellerID] = userdomain.User{ID: sellerID, Level: 1}
		f.users.users[discovererID] = userdomain.User{ID: discovererID, Level: 1}

		before := time.Now()
		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		after := time.Now()
		if err != nil {
			t.Fatalf("SettleWorkshopBuys: %v", err)
		}
		if n != 1 {
			t.Fatalf("settled = %d, want 1", n)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx",
			"market.FindByID", "material.FindByID", "market.Take",
			"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID",
			"user.FindByID", "user.UpdateLevelXPByID",
			"material.IncrementSoldCount", "robot.Create", "tx.Commit")

		// Batch read: limit 50 with a now inside the call window.
		if len(f.markets.dueCalls) != 1 {
			t.Fatalf("due calls = %+v, want 1", f.markets.dueCalls)
		}
		dc := f.markets.dueCalls[0]
		if dc.limit != 50 {
			t.Fatalf("due limit = %d, want 50", dc.limit)
		}
		if dc.now.Before(before) || dc.now.After(after) {
			t.Fatalf("due now = %v, want within [%v, %v]", dc.now, before, after)
		}
		if !reflect.DeepEqual(f.markets.findIDs, []uint{10}) {
			t.Fatalf("market.FindByID ids = %v, want [10] (re-fetch inside tx)", f.markets.findIDs)
		}
		if !reflect.DeepEqual(f.markets.takes, []takeCall{{10, 3}}) {
			t.Fatalf("takes = %+v, want full listing amount 3", f.markets.takes)
		}

		// Seller balance + cost (3 * 100), no buyer debit and no inventory.
		if !reflect.DeepEqual(f.users.credits, []balanceCall{{sellerID, 300}}) {
			t.Fatalf("credits = %+v, want seller 20 credited 300", f.users.credits)
		}
		if len(f.users.debits) != 0 {
			t.Fatalf("debits = %+v, want none (no buyer)", f.users.debits)
		}
		if len(f.inventory.adds) != 0 || len(f.inventory.consumes) != 0 {
			t.Fatalf("inventory adds=%+v consumes=%+v, want none", f.inventory.adds, f.inventory.consumes)
		}

		// Seller XP += 3 * (30 + 100) = 390; discoverer XP += 390 / 10 = 39.
		wantUpdates := []userdomain.User{
			{ID: sellerID, XP: 390, Level: 1},
			{ID: discovererID, XP: 39, Level: 1},
		}
		if !reflect.DeepEqual(f.users.updates, wantUpdates) {
			t.Fatalf("user updates = %+v, want %+v", f.users.updates, wantUpdates)
		}
		if got := f.users.users[sellerID]; got.XP != 390 || got.Level != 1 {
			t.Fatalf("seller = %+v, want XP 390 level 1", got)
		}
		if got := f.users.users[discovererID]; got.XP != 39 || got.Level != 1 {
			t.Fatalf("discoverer = %+v, want XP 39 level 1", got)
		}
		if !reflect.DeepEqual(f.users.userFinds, []uint{sellerID, discovererID}) {
			t.Fatalf("user finds = %v, want [20 30]", f.users.userFinds)
		}

		if !reflect.DeepEqual(f.materials.increments, []incrementCall{{5, 3}}) {
			t.Fatalf("sold count increments = %+v, want material 5 +3", f.materials.increments)
		}
		if len(f.robots.events) != 1 {
			t.Fatalf("robot events = %+v, want exactly 1", f.robots.events)
		}
		ev := f.robots.events[0]
		if ev.UserID != sellerID || ev.MaterialID != 5 || ev.MarketID != 10 || ev.Amount != 3 || ev.Price != 100 {
			t.Fatalf("robot event = %+v, want seller 20 material 5 market 10 amount 3 price 100", ev)
		}
		if !ev.CreatedAt.Equal(dc.now) {
			t.Fatalf("event CreatedAt = %v, want tick now %v", ev.CreatedAt, dc.now)
		}
		if ev.AcknowledgedAt != nil || ev.ID != 0 {
			t.Fatalf("event = %+v, want new unacknowledged event", ev)
		}
	})

	t.Run("seller is also discoverer: both XP steps run sequentially with level up", func(t *testing.T) {
		const sellerID = uint(20)
		f := newFixture()
		now := time.Now()
		listing := workshopListing(10, sellerID, 5, 3, now.Add(-time.Second))
		useDue(f, listing)
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: sellerID, Price: 100, MixTime: 30}
		// 950 + 390 = 1340 → level 2 with 340 XP; then +39 = 379 XP at level 2.
		f.users.users[sellerID] = userdomain.User{ID: sellerID, XP: 950, Level: 1}

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx",
			"market.FindByID", "material.FindByID", "market.Take",
			"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID",
			"user.FindByID", "user.UpdateLevelXPByID",
			"material.IncrementSoldCount", "robot.Create", "tx.Commit")
		if !reflect.DeepEqual(f.users.credits, []balanceCall{{sellerID, 300}}) {
			t.Fatalf("credits = %+v, want single seller credit of 300", f.users.credits)
		}
		if !reflect.DeepEqual(f.users.userFinds, []uint{sellerID, sellerID}) {
			t.Fatalf("user finds = %v, want seller read twice (seller step, discoverer step)", f.users.userFinds)
		}
		wantUpdates := []userdomain.User{
			{ID: sellerID, XP: 340, Level: 2},
			{ID: sellerID, XP: 379, Level: 2},
		}
		if !reflect.DeepEqual(f.users.updates, wantUpdates) {
			t.Fatalf("user updates = %+v, want sequential %+v", f.users.updates, wantUpdates)
		}
		if got := f.users.users[sellerID]; got.XP != 379 || got.Level != 2 {
			t.Fatalf("final seller/discoverer = %+v, want XP 379 level 2", got)
		}
		if len(f.robots.events) != 1 || f.robots.events[0].UserID != sellerID || f.robots.events[0].Amount != 3 {
			t.Fatalf("robot events = %+v, want one event for the seller", f.robots.events)
		}
	})

	t.Run("discoverer share floors to an integer", func(t *testing.T) {
		const sellerID = uint(20)
		f := newFixture()
		now := time.Now()
		// amount 1, price 100, mixTime 31 → base 131, gain 131, discoverer share 13.
		useDue(f, workshopListing(10, sellerID, 5, 1, now.Add(-time.Second)))
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: sellerID, Price: 100, MixTime: 31}
		f.users.users[sellerID] = userdomain.User{ID: sellerID, Level: 1}

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil)", n, err)
		}
		wantUpdates := []userdomain.User{
			{ID: sellerID, XP: 131, Level: 1},
			{ID: sellerID, XP: 144, Level: 1},
		}
		if !reflect.DeepEqual(f.users.updates, wantUpdates) {
			t.Fatalf("user updates = %+v, want %+v (discoverer gain 131/10 = 13)", f.users.updates, wantUpdates)
		}
	})

	t.Run("material without discoverer skips discoverer steps", func(t *testing.T) {
		const sellerID = uint(20)
		f := newFixture()
		now := time.Now()
		useDue(f, workshopListing(10, sellerID, 5, 2, now.Add(-time.Second)))
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 0, Price: 40, MixTime: 0}
		f.users.users[sellerID] = userdomain.User{ID: sellerID, Level: 1}

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx",
			"market.FindByID", "material.FindByID", "market.Take",
			"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID",
			"material.IncrementSoldCount", "robot.Create", "tx.Commit")
		if !reflect.DeepEqual(f.users.credits, []balanceCall{{sellerID, 80}}) {
			t.Fatalf("credits = %+v, want seller credited 80", f.users.credits)
		}
		if !reflect.DeepEqual(f.users.userFinds, []uint{sellerID}) {
			t.Fatalf("user finds = %v, want only the seller lookup", f.users.userFinds)
		}
		if len(f.users.updates) != 1 || f.users.updates[0].XP != 80 || f.users.updates[0].Level != 1 {
			t.Fatalf("user updates = %+v, want one seller update XP 80 level 1", f.users.updates)
		}
		if len(f.robots.events) != 1 || f.robots.events[0].Price != 40 || f.robots.events[0].Amount != 2 {
			t.Fatalf("robot events = %+v, want one event price 40 amount 2", f.robots.events)
		}
	})

	t.Run("no due listings settles nothing", func(t *testing.T) {
		f := newFixture()
		f.markets.due = []marketdomain.Market{}
		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 0 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (0, nil)", n, err)
		}
		assertCalls(t, f.rec.calls, "market.FindDueForWorkshopBuy")
		assertNoTx(t, f.rec)
	})
}

func TestSettleWorkshopBuysSkips(t *testing.T) {
	now := time.Now()
	base := func(f *fixture) {
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 30, Price: 100, MixTime: 30}
		f.users.users[20] = userdomain.User{ID: 20, Level: 1}
		f.users.users[30] = userdomain.User{ID: 30, Level: 1}
	}

	t.Run("admin listing re-read inside tx is skipped", func(t *testing.T) {
		f := newFixture()
		base(f)
		useDue(f, workshopListing(10, 0, 5, 3, now.Add(-time.Second)))

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil) (nil skip processed)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx", "market.FindByID", "tx.Commit")
		if len(f.markets.takes) != 0 || len(f.users.credits) != 0 || len(f.users.updates) != 0 ||
			len(f.materials.increments) != 0 || len(f.robots.events) != 0 {
			t.Fatalf("admin skip had side effects: takes=%+v credits=%+v updates=%+v increments=%+v events=%+v",
				f.markets.takes, f.users.credits, f.users.updates, f.materials.increments, f.robots.events)
		}
	})

	t.Run("listing without NPCBuyAt (legacy) is skipped", func(t *testing.T) {
		f := newFixture()
		base(f)
		listing := marketdomain.Market{ID: 10, UserID: 20, MaterialID: 5, Amount: 3, NPCBuyAt: nil}
		useDue(f, listing)

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx", "market.FindByID", "tx.Commit")
		if len(f.markets.takes) != 0 || len(f.users.credits) != 0 || len(f.users.updates) != 0 || len(f.robots.events) != 0 {
			t.Fatalf("legacy skip had side effects")
		}
	})

	t.Run("listing that is no longer due is skipped", func(t *testing.T) {
		f := newFixture()
		base(f)
		// Re-read listing was pushed into the future (e.g. units were added and
		// the timer reset) after the due query ran.
		useDue(f, workshopListing(10, 20, 5, 3, now.Add(time.Hour)))

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx", "market.FindByID", "tx.Commit")
		if len(f.markets.takes) != 0 || len(f.users.credits) != 0 || len(f.users.updates) != 0 || len(f.robots.events) != 0 {
			t.Fatalf("not-yet-due skip had side effects")
		}
	})

	t.Run("listing vanished before re-read is skipped", func(t *testing.T) {
		f := newFixture()
		base(f)
		f.markets.due = []marketdomain.Market{workshopListing(10, 20, 5, 3, now.Add(-time.Second))}
		f.markets.byID = map[uint]marketdomain.Market{} // NotFound on re-read

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx", "market.FindByID", "tx.Commit")
		if len(f.markets.takes) != 0 || len(f.users.credits) != 0 || len(f.users.updates) != 0 || len(f.robots.events) != 0 {
			t.Fatalf("vanished-listing skip had side effects")
		}
	})

	t.Run("take conflict (listing gone or amount changed) is skipped", func(t *testing.T) {
		f := newFixture()
		base(f)
		listing := workshopListing(10, 20, 5, 3, now.Add(-time.Second))
		useDue(f, listing)
		f.markets.takeErrs = map[uint]error{
			10: apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems),
		}

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil) (changed listing skipped)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx",
			"market.FindByID", "material.FindByID", "market.Take", "tx.Commit")
		if !reflect.DeepEqual(f.markets.takes, []takeCall{{10, 3}}) {
			t.Fatalf("takes = %+v, want [{10 3}]", f.markets.takes)
		}
		if len(f.users.credits) != 0 || len(f.users.userFinds) != 0 || len(f.users.updates) != 0 ||
			len(f.materials.increments) != 0 || len(f.robots.events) != 0 {
			t.Fatalf("take-conflict skip had side effects: credits=%+v finds=%v updates=%+v increments=%+v events=%+v",
				f.users.credits, f.users.userFinds, f.users.updates, f.materials.increments, f.robots.events)
		}
	})

	t.Run("take not found is skipped", func(t *testing.T) {
		f := newFixture()
		base(f)
		useDue(f, workshopListing(10, 20, 5, 3, now.Add(-time.Second)))
		f.markets.takeErrs = map[uint]error{
			10: apperr.NotFound(lang.ErrorMarketNotFound, lang.MessageMarketNotFound),
		}

		n, err := f.usecase.SettleWorkshopBuys(context.Background())
		if err != nil || n != 1 {
			t.Fatalf("SettleWorkshopBuys = (%d, %v), want (1, nil)", n, err)
		}
		assertCalls(t, f.rec.calls,
			"market.FindDueForWorkshopBuy", "tx.WithTx",
			"market.FindByID", "material.FindByID", "market.Take", "tx.Commit")
		if len(f.users.credits) != 0 || len(f.users.updates) != 0 || len(f.robots.events) != 0 {
			t.Fatalf("take not-found skip had side effects")
		}
	})
}

func TestSettleWorkshopBuysRollsBackOnFailure(t *testing.T) {
	boom := errors.New("boom")
	now := time.Now()

	// A standard due listing: seller 20, discoverer 30, material 5 (price 100,
	// mixTime 30), amount 3. Each case breaks exactly one step.
	setup := func(f *fixture) {
		useDue(f, workshopListing(10, 20, 5, 3, now.Add(-time.Second)))
		f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 30, Price: 100, MixTime: 30}
		f.users.users[20] = userdomain.User{ID: 20, Level: 1}
		f.users.users[30] = userdomain.User{ID: 30, Level: 1}
	}
	prefix := []string{
		"market.FindDueForWorkshopBuy", "tx.WithTx",
		"market.FindByID", "material.FindByID", "market.Take",
	}

	cases := []struct {
		name        string
		setup       func(*fixture)
		wantKind    apperr.Kind
		wantName    string
		sameErr     error
		calls       []string
		wantCredits int
		wantUpdates int
		wantEvents  int
	}{
		{
			name: "credit balance failure rolls back before XP",
			setup: func(f *fixture) {
				f.users.creditErrs = map[uint]error{20: boom}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls: append(append([]string{}, prefix...), "user.CreditBalance", "tx.Rollback"),
		},
		{
			name: "credit missing seller propagates not found",
			setup: func(f *fixture) {
				f.users.creditErrs = map[uint]error{20: apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound)}
			},
			wantKind: apperr.KindNotFound, wantName: lang.ErrorUserNotFound,
			calls: append(append([]string{}, prefix...), "user.CreditBalance", "tx.Rollback"),
		},
		{
			name: "seller find failure rolls back credit",
			setup: func(f *fixture) {
				f.users.findErrs = map[uint]error{20: boom}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls:       append(append([]string{}, prefix...), "user.CreditBalance", "user.FindByID", "tx.Rollback"),
			wantCredits: 1,
		},
		{
			name: "seller XP update failure rolls back",
			setup: func(f *fixture) {
				f.users.updateErrs = map[uint]error{20: boom}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls:       append(append([]string{}, prefix...), "user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID", "tx.Rollback"),
			wantCredits: 1,
		},
		{
			name: "discoverer find failure rolls back seller changes",
			setup: func(f *fixture) {
				f.users.findErrs = map[uint]error{30: apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound)}
			},
			wantKind: apperr.KindNotFound, wantName: lang.ErrorUserNotFound,
			calls: append(append([]string{}, prefix...),
				"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID", "user.FindByID", "tx.Rollback"),
			wantCredits: 1, wantUpdates: 1,
		},
		{
			name: "discoverer XP update failure rolls back",
			setup: func(f *fixture) {
				f.users.updateErrs = map[uint]error{30: boom}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls: append(append([]string{}, prefix...),
				"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID",
				"user.FindByID", "user.UpdateLevelXPByID", "tx.Rollback"),
			wantCredits: 1, wantUpdates: 1,
		},
		{
			name: "sold count increment failure rolls back before robot event",
			setup: func(f *fixture) {
				f.materials.incrementErr = boom
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls: append(append([]string{}, prefix...),
				"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID",
				"user.FindByID", "user.UpdateLevelXPByID", "material.IncrementSoldCount", "tx.Rollback"),
			wantCredits: 1, wantUpdates: 2,
		},
		{
			name: "robot event failure rolls back everything",
			setup: func(f *fixture) {
				f.robots.createErr = boom
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls: append(append([]string{}, prefix...),
				"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID",
				"user.FindByID", "user.UpdateLevelXPByID", "material.IncrementSoldCount", "robot.Create", "tx.Rollback"),
			wantCredits: 1, wantUpdates: 2,
		},
		{
			name: "material not found propagates before take",
			setup: func(f *fixture) {
				delete(f.materials.materials, 5)
			},
			wantKind: apperr.KindNotFound, wantName: lang.ErrorMaterialNotFound,
			calls: append(append([]string{}, prefix[:4]...), "tx.Rollback"),
		},
		{
			name: "cost overflow is internal before any credit",
			setup: func(f *fixture) {
				f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 30, Price: math.MaxInt, MixTime: 0}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			calls: append(append([]string{}, prefix...), "tx.Rollback"),
		},
		{
			name: "xp base overflow is internal after credit and rolls back",
			setup: func(f *fixture) {
				f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 30, Price: 1, MixTime: math.MaxInt}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			calls:       append(append([]string{}, prefix...), "user.CreditBalance", "user.FindByID", "tx.Rollback"),
			wantCredits: 1,
		},
		{
			name: "xp gain overflow is internal after seller lookup and rolls back",
			setup: func(f *fixture) {
				// base = MaxInt/2 + 1, amount 3 → gain overflows int.
				f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 30, Price: 1, MixTime: math.MaxInt / 2}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			calls:       append(append([]string{}, prefix...), "user.CreditBalance", "user.FindByID", "tx.Rollback"),
			wantCredits: 1,
		},
		{
			name: "full take that does not remove the listing is internal",
			setup: func(f *fixture) {
				f.markets.takeOuts = map[uint]bool{10: false}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected,
			calls: append(append([]string{}, prefix...), "tx.Rollback"),
		},
		{
			name: "take internal error propagates",
			setup: func(f *fixture) {
				f.markets.takeErrs = map[uint]error{10: boom}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls: append(append([]string{}, prefix...), "tx.Rollback"),
		},
		{
			name: "listing re-read internal error propagates",
			setup: func(f *fixture) {
				f.markets.findByIDErr = map[uint]error{10: boom}
			},
			wantKind: apperr.KindInternal, wantName: lang.ErrorUnexpected, sameErr: boom,
			calls: []string{"market.FindDueForWorkshopBuy", "tx.WithTx", "market.FindByID", "tx.Rollback"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			setup(f)
			tc.setup(f)

			n, err := f.usecase.SettleWorkshopBuys(context.Background())
			if n != 0 {
				t.Fatalf("settled = %d, want 0 on failure", n)
			}
			assertAppErr(t, err, tc.wantKind, tc.wantName)
			if tc.sameErr != nil && err != tc.sameErr {
				t.Fatalf("err = %v, want propagated error identity %v", err, tc.sameErr)
			}
			assertCalls(t, f.rec.calls, tc.calls...)
			assertRolledBack(t, f.rec)
			if len(f.users.credits) != tc.wantCredits {
				t.Fatalf("successful credits = %d, want %d", len(f.users.credits), tc.wantCredits)
			}
			if len(f.users.updates) != tc.wantUpdates {
				t.Fatalf("user updates before rollback = %d, want %d", len(f.users.updates), tc.wantUpdates)
			}
			if len(f.robots.events) != tc.wantEvents {
				t.Fatalf("robot events = %d, want %d (never persisted on rollback)", len(f.robots.events), tc.wantEvents)
			}
			if len(f.users.debits) != 0 || len(f.inventory.adds) != 0 || len(f.inventory.consumes) != 0 {
				t.Fatalf("buyer side effects detected: debits=%+v adds=%+v consumes=%+v", f.users.debits, f.inventory.adds, f.inventory.consumes)
			}
		})
	}
}

func TestSettleWorkshopBuysFindDueError(t *testing.T) {
	boom := errors.New("due query failed")
	f := newFixture()
	f.markets.dueErr = boom

	n, err := f.usecase.SettleWorkshopBuys(context.Background())
	if n != 0 {
		t.Fatalf("settled = %d, want 0", n)
	}
	if err != boom {
		t.Fatalf("err = %v, want propagated due query error", err)
	}
	assertCalls(t, f.rec.calls, "market.FindDueForWorkshopBuy")
	assertNoTx(t, f.rec)
}

func TestSettleWorkshopBuysContinuesAfterFailure(t *testing.T) {
	firstBoom := errors.New("credit failed for seller 20")
	lastBoom := errors.New("credit failed for seller 22")
	f := newFixture()
	now := time.Now()

	// Three due listings processed in due order: 10, 11, 12. Listings 10 and 12
	// fail on seller credit; listing 11 must still settle in its own transaction.
	useDue(f,
		workshopListing(10, 20, 5, 1, now.Add(-3*time.Second)),
		workshopListing(11, 21, 5, 2, now.Add(-2*time.Second)),
		workshopListing(12, 22, 5, 1, now.Add(-time.Second)),
	)
	f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 0, Price: 100, MixTime: 30}
	for _, sellerID := range []uint{20, 21, 22} {
		f.users.users[sellerID] = userdomain.User{ID: sellerID, Level: 1}
	}
	f.users.creditErrs = map[uint]error{20: firstBoom, 22: lastBoom}

	n, err := f.usecase.SettleWorkshopBuys(context.Background())
	if n != 1 {
		t.Fatalf("settled = %d, want 1 (only listing 11)", n)
	}
	if err != firstBoom {
		t.Fatalf("err = %v, want first error %v (not later error %v)", err, firstBoom, lastBoom)
	}
	if f.rec.txBegins != 3 || f.rec.txRollbacks != 2 || f.rec.txCommits != 1 {
		t.Fatalf("tx begins/rollbacks/commits = %d/%d/%d, want 3/2/1", f.rec.txBegins, f.rec.txRollbacks, f.rec.txCommits)
	}
	assertCalls(t, f.rec.calls,
		"market.FindDueForWorkshopBuy",
		"tx.WithTx", "market.FindByID", "material.FindByID", "market.Take", "user.CreditBalance", "tx.Rollback",
		"tx.WithTx", "market.FindByID", "material.FindByID", "market.Take",
		"user.CreditBalance", "user.FindByID", "user.UpdateLevelXPByID",
		"material.IncrementSoldCount", "robot.Create", "tx.Commit",
		"tx.WithTx", "market.FindByID", "material.FindByID", "market.Take", "user.CreditBalance", "tx.Rollback",
	)
	if !reflect.DeepEqual(f.markets.findIDs, []uint{10, 11, 12}) {
		t.Fatalf("re-read ids = %v, want [10 11 12]", f.markets.findIDs)
	}
	if !reflect.DeepEqual(f.markets.takes, []takeCall{{10, 1}, {11, 2}, {12, 1}}) {
		t.Fatalf("takes = %+v, want full amounts for all three listings", f.markets.takes)
	}
	if !reflect.DeepEqual(f.users.credits, []balanceCall{{21, 200}}) {
		t.Fatalf("credits = %+v, want only seller 21 credited 200", f.users.credits)
	}
	if len(f.users.updates) != 1 || f.users.updates[0].ID != 21 || f.users.updates[0].XP != 2*(30+100) {
		t.Fatalf("user updates = %+v, want only seller 21 XP 260", f.users.updates)
	}
	if got := f.users.users[20]; got.XP != 0 || got.Level != 1 {
		t.Fatalf("failed seller 20 = %+v, want untouched XP 0 level 1", got)
	}
	if got := f.users.users[22]; got.XP != 0 || got.Level != 1 {
		t.Fatalf("failed seller 22 = %+v, want untouched XP 0 level 1", got)
	}
	if got := f.users.users[21]; got.XP != 260 || got.Level != 1 {
		t.Fatalf("settled seller 21 = %+v, want XP 260 level 1", got)
	}
	if !reflect.DeepEqual(f.materials.increments, []incrementCall{{5, 2}}) {
		t.Fatalf("sold count increments = %+v, want only material 5 +2", f.materials.increments)
	}
	if len(f.robots.events) != 1 {
		t.Fatalf("robot events = %+v, want only listing 11", f.robots.events)
	}
	ev := f.robots.events[0]
	if ev.UserID != 21 || ev.MarketID != 11 || ev.MaterialID != 5 || ev.Amount != 2 || ev.Price != 100 {
		t.Fatalf("robot event = %+v, want seller 21 market 11 amount 2 price 100", ev)
	}
	if len(f.users.debits) != 0 || len(f.inventory.adds) != 0 {
		t.Fatalf("buyer side effects detected: debits=%+v adds=%+v", f.users.debits, f.inventory.adds)
	}
}

func TestSettleWorkshopListingSkipsAdminAndNotDueDirectly(t *testing.T) {
	// Directly exercise the per-listing guard even if the due query were to
	// return an ineligible row: admin ownership, nil due time, and future due
	// time must all be no-ops.
	now := time.Now()
	future := now.Add(time.Second)
	cases := []struct {
		name   string
		market marketdomain.Market
	}{
		{"admin", marketdomain.Market{ID: 1, UserID: 0, MaterialID: 5, Amount: 1, NPCBuyAt: &future}},
		{"nil due", marketdomain.Market{ID: 1, UserID: 20, MaterialID: 5, Amount: 1, NPCBuyAt: nil}},
		{"future due", marketdomain.Market{ID: 1, UserID: 20, MaterialID: 5, Amount: 1, NPCBuyAt: &future}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newFixture()
			f.markets.byID = map[uint]marketdomain.Market{tc.market.ID: tc.market}
			f.materials.materials[5] = materialdomain.Material{ID: 5, UserID: 30, Price: 100, MixTime: 30}
			f.users.users[20] = userdomain.User{ID: 20, Level: 1}
			f.users.users[30] = userdomain.User{ID: 30, Level: 1}

			if err := f.usecase.settleWorkshopListing(context.Background(), tc.market.ID, now); err != nil {
				t.Fatalf("settleWorkshopListing: %v", err)
			}
			assertCalls(t, f.rec.calls, "market.FindByID")
			if len(f.markets.takes) != 0 || len(f.users.credits) != 0 || len(f.users.updates) != 0 ||
				len(f.materials.increments) != 0 || len(f.robots.events) != 0 {
				t.Fatalf("skip had side effects: takes=%+v credits=%+v updates=%+v increments=%+v events=%+v",
					f.markets.takes, f.users.credits, f.users.updates, f.materials.increments, f.robots.events)
			}
		})
	}
}
