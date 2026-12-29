package usecase

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"sort"
	"testing"
	"time"

	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/internal/modules/robotevents/core/dto"
	"chem-factory/internal/modules/robotevents/core/port"
	robotdomain "chem-factory/internal/modules/robotevents/domain"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

type fakeEventRepo struct {
	listEvents []robotdomain.RobotEvent
	listErr    error
	ackAt      time.Time
	ackErr     error

	listCalls        int
	listUserID       uint
	listIncludeAcked bool
	ackCalls         int
	ackID            uint
	ackUserID        uint
	ackNow           time.Time
}

func (f *fakeEventRepo) ListByUser(_ context.Context, userID uint, includeAcked bool) ([]robotdomain.RobotEvent, error) {
	f.listCalls++
	f.listUserID = userID
	f.listIncludeAcked = includeAcked
	if f.listErr != nil {
		return nil, f.listErr
	}
	if f.listEvents == nil {
		return []robotdomain.RobotEvent{}, nil
	}
	return f.listEvents, nil
}

func (f *fakeEventRepo) AckOwned(_ context.Context, id, userID uint, now time.Time) (time.Time, error) {
	f.ackCalls++
	f.ackID = id
	f.ackUserID = userID
	f.ackNow = now
	if f.ackErr != nil {
		return time.Time{}, f.ackErr
	}
	return f.ackAt, nil
}

type fakeMaterialRepo struct {
	materials map[uint]materialdomain.Material
	errs      map[uint]error
	calls     []uint
}

func (f *fakeMaterialRepo) FindByID(_ context.Context, id uint) (materialdomain.Material, error) {
	f.calls = append(f.calls, id)
	if err, ok := f.errs[id]; ok && err != nil {
		return materialdomain.Material{}, err
	}
	m, ok := f.materials[id]
	if !ok {
		return materialdomain.Material{}, apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
	}
	return m, nil
}

type fakeFavoriteRepo struct {
	ids    map[uint]bool
	err    error
	calls  int
	userID uint
}

func (f *fakeFavoriteRepo) FindFavoriteIDs(_ context.Context, userID uint) (map[uint]bool, error) {
	f.calls++
	f.userID = userID
	if f.err != nil {
		return nil, f.err
	}
	if f.ids == nil {
		return map[uint]bool{}, nil
	}
	return f.ids, nil
}

var (
	_ port.EventRepository    = (*fakeEventRepo)(nil)
	_ port.MaterialRepository = (*fakeMaterialRepo)(nil)
	_ port.FavoriteRepository = (*fakeFavoriteRepo)(nil)
)

func testLogo(fill string) pkgdto.LogoGrid {
	var g pkgdto.LogoGrid
	for r := range g {
		for c := range g[r] {
			g[r][c] = fill
		}
	}
	return g
}

func newService(eventRepo *fakeEventRepo, materialRepo *fakeMaterialRepo, favoriteRepo *fakeFavoriteRepo) *robotEventUsecase {
	return NewRobotEventUsecase(eventRepo, materialRepo, favoriteRepo)
}

func TestListEmptyEventsReturnsNilSlice(t *testing.T) {
	ctx := context.Background()
	eventRepo := &fakeEventRepo{listEvents: nil} // fake returns a non-nil empty slice
	materialRepo := &fakeMaterialRepo{}
	favoriteRepo := &fakeFavoriteRepo{}
	service := newService(eventRepo, materialRepo, favoriteRepo)

	response, err := service.List(ctx, 42, false)
	if err != nil {
		t.Fatalf("List error: %v", err)
	}
	if response.Events != nil {
		t.Fatalf("Events = %#v, want nil", response.Events)
	}
	if len(response.Events) != 0 {
		t.Fatalf("len(Events) = %d, want 0", len(response.Events))
	}
	if eventRepo.listCalls != 1 || eventRepo.listUserID != 42 || eventRepo.listIncludeAcked {
		t.Fatalf("ListByUser calls=%d user=%d includeAcked=%v, want 1/42/false", eventRepo.listCalls, eventRepo.listUserID, eventRepo.listIncludeAcked)
	}
	if favoriteRepo.calls != 0 {
		t.Fatalf("favoriteRepo calls = %d, want 0 (no favorites lookup for empty events)", favoriteRepo.calls)
	}
	if len(materialRepo.calls) != 0 {
		t.Fatalf("materialRepo calls = %v, want none", materialRepo.calls)
	}

	raw, err := json.Marshal(response)
	if err != nil {
		t.Fatalf("json.Marshal error: %v", err)
	}
	if got, want := string(raw), `{"events":null}`; got != want {
		t.Fatalf("json = %s, want %s", got, want)
	}
}

func TestListEnrichesEventsWithMaterialMeta(t *testing.T) {
	ctx := context.Background()
	createdAt := time.Date(2026, 12, 25, 11, 0, 0, 0, time.UTC)
	ackedAt := createdAt.Add(5 * time.Second)
	logoWeed := testLogo("#7c5cff")
	logoWax := testLogo("#33c3a6")

	events := []robotdomain.RobotEvent{
		{ID: 9, UserID: 42, MaterialID: 7, MarketID: 14, Amount: 2, Price: 155, CreatedAt: createdAt},
		{ID: 10, UserID: 42, MaterialID: 8, MarketID: 15, Amount: 1, Price: 90, CreatedAt: createdAt.Add(time.Minute), AcknowledgedAt: &ackedAt},
	}
	eventRepo := &fakeEventRepo{listEvents: events}
	materialRepo := &fakeMaterialRepo{
		materials: map[uint]materialdomain.Material{
			7: {ID: 7, Name: "weed", Price: 155, Type: "solid", Logo: logoWeed, SoldCount: 12},
			8: {ID: 8, Name: "wax", Price: 90, Type: "liquid", Logo: logoWax, SoldCount: 0},
		},
	}
	favoriteRepo := &fakeFavoriteRepo{ids: map[uint]bool{7: true}}
	service := newService(eventRepo, materialRepo, favoriteRepo)

	response, err := service.List(ctx, 42, true)
	if err != nil {
		t.Fatalf("List error: %v", err)
	}
	if len(response.Events) != 2 {
		t.Fatalf("len(Events) = %d, want 2", len(response.Events))
	}
	if eventRepo.listIncludeAcked != true {
		t.Fatal("includeAcked was not forwarded to ListByUser")
	}
	if favoriteRepo.calls != 1 || favoriteRepo.userID != 42 {
		t.Fatalf("FindFavoriteIDs calls=%d user=%d, want 1/42", favoriteRepo.calls, favoriteRepo.userID)
	}
	if want := []uint{7, 8}; !reflect.DeepEqual(materialRepo.calls, want) {
		t.Fatalf("materialRepo calls = %v, want %v", materialRepo.calls, want)
	}

	first := response.Events[0]
	if first.ID != 9 || first.MaterialID != 7 || first.MaterialName != "weed" {
		t.Fatalf("first event identity = %+v", first)
	}
	if first.MaterialType != "solid" || first.Favorite != true || first.SoldCount != 12 || first.MaterialPrice != 155 {
		t.Fatalf("first event meta = type %q favorite %v sold %d price %d, want solid/true/12/155", first.MaterialType, first.Favorite, first.SoldCount, first.MaterialPrice)
	}
	if first.MaterialLogo == nil || *first.MaterialLogo != logoWeed {
		t.Fatalf("first event logo = %v, want %v", first.MaterialLogo, logoWeed)
	}
	if first.Amount != 2 || first.Price != 155 || first.MarketID != 14 || !first.CreatedAt.Equal(createdAt) {
		t.Fatalf("first event fields = %+v", first)
	}
	if first.AcknowledgedAt != nil {
		t.Fatalf("first event acknowledged_at = %v, want nil", *first.AcknowledgedAt)
	}

	second := response.Events[1]
	if second.ID != 10 || second.MaterialID != 8 || second.MaterialName != "wax" {
		t.Fatalf("second event identity = %+v", second)
	}
	if second.MaterialType != "liquid" || second.Favorite != false || second.SoldCount != 0 || second.MaterialPrice != 90 {
		t.Fatalf("second event meta = type %q favorite %v sold %d price %d, want liquid/false/0/90", second.MaterialType, second.Favorite, second.SoldCount, second.MaterialPrice)
	}
	if second.MaterialLogo == nil || *second.MaterialLogo != logoWax {
		t.Fatalf("second event logo = %v, want %v", second.MaterialLogo, logoWax)
	}
	if second.Amount != 1 || second.Price != 90 || second.MarketID != 15 || !second.CreatedAt.Equal(createdAt.Add(time.Minute)) {
		t.Fatalf("second event fields = %+v", second)
	}
	if second.AcknowledgedAt == nil || !second.AcknowledgedAt.Equal(ackedAt) {
		t.Fatalf("second event acknowledged_at = %v, want %v", second.AcknowledgedAt, ackedAt)
	}

	t.Run("acknowledged_at is copied, not aliased", func(t *testing.T) {
		wantAcked := ackedAt
		*events[1].AcknowledgedAt = ackedAt.Add(time.Hour)
		if !response.Events[1].AcknowledgedAt.Equal(wantAcked) {
			t.Fatalf("response acknowledged_at changed with repo event: got %v, want %v", response.Events[1].AcknowledgedAt, wantAcked)
		}
	})

	t.Run("logo is a pointer to a copy", func(t *testing.T) {
		mutated := logoWeed
		mutated[0][0] = "#000000"
		materialRepo.materials[7] = materialdomain.Material{ID: 7, Name: "weed", Type: "solid", Logo: mutated, SoldCount: 12}
		if *response.Events[0].MaterialLogo != logoWeed {
			t.Fatal("response logo changed with the material map entry")
		}
		(*response.Events[0].MaterialLogo)[0][0] = "#ffffff"
		if logoWeed[0][0] != "#7c5cff" {
			t.Fatal("the source logo was mutated through the response logo pointer")
		}
	})
}

func TestListJSONShape(t *testing.T) {
	ctx := context.Background()
	createdAt := time.Date(2026, 12, 25, 11, 0, 0, 0, time.UTC)
	ackedAt := createdAt.Add(5 * time.Second)
	logo := testLogo("#7c5cff")

	eventRepo := &fakeEventRepo{listEvents: []robotdomain.RobotEvent{
		{ID: 9, UserID: 42, MaterialID: 7, MarketID: 14, Amount: 2, Price: 155, CreatedAt: createdAt},
		{ID: 10, UserID: 42, MaterialID: 7, MarketID: 15, Amount: 1, Price: 155, CreatedAt: createdAt, AcknowledgedAt: &ackedAt},
	}}
	materialRepo := &fakeMaterialRepo{materials: map[uint]materialdomain.Material{
		7: {ID: 7, Name: "weed", Price: 155, Type: "solid", Logo: logo, SoldCount: 12},
	}}
	favoriteRepo := &fakeFavoriteRepo{ids: map[uint]bool{7: true}}
	service := newService(eventRepo, materialRepo, favoriteRepo)

	response, err := service.List(ctx, 42, true)
	if err != nil {
		t.Fatalf("List error: %v", err)
	}
	raw, err := json.Marshal(response)
	if err != nil {
		t.Fatalf("json.Marshal error: %v", err)
	}

	var top map[string]json.RawMessage
	if err := json.Unmarshal(raw, &top); err != nil {
		t.Fatalf("json.Unmarshal top error: %v", err)
	}
	if len(top) != 1 {
		t.Fatalf("top-level keys = %v, want exactly [events]", keysOf(top))
	}
	var events []map[string]json.RawMessage
	if err := json.Unmarshal(top["events"], &events); err != nil {
		t.Fatalf("json.Unmarshal events error: %v", err)
	}
	if len(events) != 2 {
		t.Fatalf("events length = %d, want 2", len(events))
	}

	wantKeys := []string{
		"acknowledged_at", "amount", "created_at", "favorite", "id", "market_id",
		"material_id", "material_logo", "material_name", "material_price", "material_type", "price", "sold_count",
	}
	for i, item := range events {
		if got := keysOf(item); !reflect.DeepEqual(got, wantKeys) {
			t.Errorf("event[%d] keys = %v, want %v", i, got, wantKeys)
		}
	}

	var first struct {
		ID             uint             `json:"id"`
		MaterialID     uint             `json:"material_id"`
		MaterialName   string           `json:"material_name"`
		MaterialType   string           `json:"material_type"`
		MaterialLogo   *pkgdto.LogoGrid `json:"material_logo"`
		Favorite       bool             `json:"favorite"`
		SoldCount      int              `json:"sold_count"`
		MaterialPrice  int              `json:"material_price"`
		Amount         int              `json:"amount"`
		Price          int              `json:"price"`
		MarketID       uint             `json:"market_id"`
		CreatedAt      string           `json:"created_at"`
		AcknowledgedAt *string          `json:"acknowledged_at"`
	}
	var rawEvents []json.RawMessage
	if err := json.Unmarshal(top["events"], &rawEvents); err != nil {
		t.Fatalf("json.Unmarshal raw events error: %v", err)
	}
	if err := json.Unmarshal(rawEvents[0], &first); err != nil {
		t.Fatalf("json.Unmarshal first event error: %v", err)
	}
	if first.ID != 9 || first.MaterialID != 7 || first.MaterialName != "weed" || first.MaterialType != "solid" {
		t.Errorf("first identity = %+v", first)
	}
	if first.MaterialLogo == nil || *first.MaterialLogo != logo {
		t.Errorf("first material_logo = %v, want %v", first.MaterialLogo, logo)
	}
	if !first.Favorite || first.SoldCount != 12 || first.MaterialPrice != 155 || first.Amount != 2 || first.Price != 155 || first.MarketID != 14 {
		t.Errorf("first fields = %+v", first)
	}
	if first.CreatedAt != "2026-12-25T11:00:00Z" {
		t.Errorf("first created_at = %q, want 2026-12-25T11:00:00Z", first.CreatedAt)
	}
	if first.AcknowledgedAt != nil {
		t.Errorf("first acknowledged_at = %q, want null", *first.AcknowledgedAt)
	}

	var second struct {
		AcknowledgedAt *string `json:"acknowledged_at"`
	}
	if err := json.Unmarshal(rawEvents[1], &second); err != nil {
		t.Fatalf("json.Unmarshal second event error: %v", err)
	}
	if second.AcknowledgedAt == nil || *second.AcknowledgedAt != "2026-12-25T11:00:05Z" {
		t.Errorf("second acknowledged_at = %v, want 2026-12-25T11:00:05Z", second.AcknowledgedAt)
	}
}

func TestListPropagatesRepositoryErrors(t *testing.T) {
	ctx := context.Background()

	t.Run("event list apperr", func(t *testing.T) {
		wantErr := apperr.Internal(errors.New("event list boom"))
		eventRepo := &fakeEventRepo{listErr: wantErr}
		materialRepo := &fakeMaterialRepo{}
		favoriteRepo := &fakeFavoriteRepo{}
		service := newService(eventRepo, materialRepo, favoriteRepo)

		response, err := service.List(ctx, 42, false)
		if err != wantErr {
			t.Fatalf("err = %v, want exact %v", err, wantErr)
		}
		if response.Events != nil {
			t.Fatalf("Events = %#v, want nil", response.Events)
		}
		if favoriteRepo.calls != 0 || len(materialRepo.calls) != 0 {
			t.Fatalf("favorite calls=%d material calls=%v, want none", favoriteRepo.calls, materialRepo.calls)
		}
	})

	t.Run("event list plain error", func(t *testing.T) {
		wantErr := errors.New("plain list failure")
		service := newService(&fakeEventRepo{listErr: wantErr}, &fakeMaterialRepo{}, &fakeFavoriteRepo{})
		if _, err := service.List(ctx, 42, false); !errors.Is(err, wantErr) {
			t.Fatalf("err = %v, want %v", err, wantErr)
		}
	})

	t.Run("favorite map error", func(t *testing.T) {
		wantErr := apperr.Internal(errors.New("favorites boom"))
		eventRepo := &fakeEventRepo{listEvents: []robotdomain.RobotEvent{{ID: 1, MaterialID: 7}}}
		materialRepo := &fakeMaterialRepo{}
		favoriteRepo := &fakeFavoriteRepo{err: wantErr}
		service := newService(eventRepo, materialRepo, favoriteRepo)

		response, err := service.List(ctx, 42, false)
		if err != wantErr {
			t.Fatalf("err = %v, want exact %v", err, wantErr)
		}
		if response.Events != nil {
			t.Fatalf("Events = %#v, want nil", response.Events)
		}
		if favoriteRepo.calls != 1 {
			t.Fatalf("favorite calls = %d, want 1", favoriteRepo.calls)
		}
		if len(materialRepo.calls) != 0 {
			t.Fatalf("material calls = %v, want none", materialRepo.calls)
		}
	})
}

func TestListMaterialErrors(t *testing.T) {
	ctx := context.Background()
	events := []robotdomain.RobotEvent{
		{ID: 1, MaterialID: 7},
		{ID: 2, MaterialID: 8},
	}

	t.Run("material not found is propagated as 404", func(t *testing.T) {
		repoErr := apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
		materialRepo := &fakeMaterialRepo{errs: map[uint]error{7: repoErr}}
		service := newService(&fakeEventRepo{listEvents: events}, materialRepo, &fakeFavoriteRepo{})

		response, err := service.List(ctx, 42, false)
		if err == nil {
			t.Fatal("List error = nil, want material not found")
		}
		if !apperr.Is(err, apperr.KindNotFound) {
			t.Fatalf("error kind = %v, want not found", apperr.KindOf(err))
		}
		ae := apperr.From(err)
		if ae.Name != lang.ErrorMaterialNotFound || ae.Message != lang.MessageMaterialNotFound {
			t.Fatalf("error = %q/%q, want %q/%q", ae.Name, ae.Message, lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
		}
		if !errors.Is(err, repoErr) {
			t.Fatalf("error %v does not wrap repo error %v", err, repoErr)
		}
		if response.Events != nil {
			t.Fatalf("Events = %#v, want nil", response.Events)
		}
		if want := []uint{7}; !reflect.DeepEqual(materialRepo.calls, want) {
			t.Fatalf("material calls = %v, want %v (must stop at first failure)", materialRepo.calls, want)
		}
	})

	t.Run("any NotFound is normalized to material not found", func(t *testing.T) {
		repoErr := apperr.NotFound("something else", "something else")
		materialRepo := &fakeMaterialRepo{errs: map[uint]error{8: repoErr}}
		service := newService(&fakeEventRepo{listEvents: events[1:]}, materialRepo, &fakeFavoriteRepo{})

		_, err := service.List(ctx, 42, false)
		ae := apperr.From(err)
		if apperr.KindOf(err) != apperr.KindNotFound || ae.Name != lang.ErrorMaterialNotFound || ae.Message != lang.MessageMaterialNotFound {
			t.Fatalf("error = %v (%q/%q), want 404 material not found", apperr.KindOf(err), ae.Name, ae.Message)
		}
		if !errors.Is(err, repoErr) {
			t.Fatalf("error %v does not wrap repo error %v", err, repoErr)
		}
	})

	t.Run("internal error is propagated unchanged", func(t *testing.T) {
		wantErr := apperr.Internal(errors.New("material db boom"))
		materialRepo := &fakeMaterialRepo{errs: map[uint]error{7: wantErr}}
		service := newService(&fakeEventRepo{listEvents: events}, materialRepo, &fakeFavoriteRepo{})

		response, err := service.List(ctx, 42, false)
		if err != wantErr {
			t.Fatalf("err = %v, want exact %v", err, wantErr)
		}
		if apperr.KindOf(err) != apperr.KindInternal {
			t.Fatalf("error kind = %v, want internal", apperr.KindOf(err))
		}
		if response.Events != nil {
			t.Fatalf("Events = %#v, want nil", response.Events)
		}
		if want := []uint{7}; !reflect.DeepEqual(materialRepo.calls, want) {
			t.Fatalf("material calls = %v, want %v", materialRepo.calls, want)
		}
	})

	t.Run("plain error is propagated unchanged", func(t *testing.T) {
		wantErr := errors.New("plain material failure")
		materialRepo := &fakeMaterialRepo{errs: map[uint]error{7: wantErr}}
		service := newService(&fakeEventRepo{listEvents: events}, materialRepo, &fakeFavoriteRepo{})

		if _, err := service.List(ctx, 42, false); !errors.Is(err, wantErr) {
			t.Fatalf("err = %v, want %v", err, wantErr)
		}
		if apperr.KindOf(wantErr) != apperr.KindInternal {
			t.Fatal("sanity: plain error must classify as internal at the HTTP boundary")
		}
	})
}

func TestAckSuccess(t *testing.T) {
	ctx := context.Background()
	ackAt := time.Date(2026, 12, 25, 11, 0, 5, 0, time.UTC)
	eventRepo := &fakeEventRepo{ackAt: ackAt}
	service := newService(eventRepo, &fakeMaterialRepo{}, &fakeFavoriteRepo{})

	before := time.Now()
	response, err := service.Ack(ctx, 42, 9)
	after := time.Now()
	if err != nil {
		t.Fatalf("Ack error: %v", err)
	}
	if response.Message != lang.MessageRobotEventAcknowledged {
		t.Errorf("Message = %q, want %q", response.Message, lang.MessageRobotEventAcknowledged)
	}
	if response.ID != 9 {
		t.Errorf("ID = %d, want 9", response.ID)
	}
	if !response.AcknowledgedAt.Equal(ackAt) {
		t.Errorf("AcknowledgedAt = %v, want %v", response.AcknowledgedAt, ackAt)
	}
	if eventRepo.ackCalls != 1 || eventRepo.ackID != 9 || eventRepo.ackUserID != 42 {
		t.Fatalf("AckOwned calls=%d id=%d user=%d, want 1/9/42", eventRepo.ackCalls, eventRepo.ackID, eventRepo.ackUserID)
	}
	if eventRepo.ackNow.Before(before) || eventRepo.ackNow.After(after) {
		t.Fatalf("AckOwned now = %v, want within [%v, %v]", eventRepo.ackNow, before, after)
	}
}

func TestAckZeroEventIDIsBadRequest(t *testing.T) {
	ctx := context.Background()
	eventRepo := &fakeEventRepo{ackAt: time.Now()}
	service := newService(eventRepo, &fakeMaterialRepo{}, &fakeFavoriteRepo{})

	response, err := service.Ack(ctx, 42, 0)
	if err == nil {
		t.Fatal("Ack error = nil, want invalid event id")
	}
	if apperr.KindOf(err) != apperr.KindBadRequest {
		t.Fatalf("error kind = %v, want bad request", apperr.KindOf(err))
	}
	ae := apperr.From(err)
	if ae.Name != lang.ErrorInvalidEventID || ae.Message != lang.MessageInvalidEventID {
		t.Fatalf("error = %q/%q, want %q/%q", ae.Name, ae.Message, lang.ErrorInvalidEventID, lang.MessageInvalidEventID)
	}
	if response != (dto.AckResponse{}) {
		t.Fatalf("response = %+v, want zero value", response)
	}
	if eventRepo.ackCalls != 0 {
		t.Fatalf("AckOwned calls = %d, want 0", eventRepo.ackCalls)
	}
}

func TestAckPropagatesRepositoryErrors(t *testing.T) {
	ctx := context.Background()

	t.Run("not found", func(t *testing.T) {
		repoErr := apperr.NotFound(lang.ErrorRobotEventNotFound, lang.MessageRobotEventNotFound)
		eventRepo := &fakeEventRepo{ackErr: repoErr}
		service := newService(eventRepo, &fakeMaterialRepo{}, &fakeFavoriteRepo{})

		response, err := service.Ack(ctx, 42, 9)
		if apperr.KindOf(err) != apperr.KindNotFound {
			t.Fatalf("error kind = %v, want not found", apperr.KindOf(err))
		}
		ae := apperr.From(err)
		if ae.Name != lang.ErrorRobotEventNotFound || ae.Message != lang.MessageRobotEventNotFound {
			t.Fatalf("error = %q/%q, want %q/%q", ae.Name, ae.Message, lang.ErrorRobotEventNotFound, lang.MessageRobotEventNotFound)
		}
		if !errors.Is(err, repoErr) {
			t.Fatalf("error %v does not wrap repo error %v", err, repoErr)
		}
		if response != (dto.AckResponse{}) {
			t.Fatalf("response = %+v, want zero value", response)
		}
		if eventRepo.ackCalls != 1 || eventRepo.ackID != 9 || eventRepo.ackUserID != 42 {
			t.Fatalf("AckOwned calls=%d id=%d user=%d, want 1/9/42", eventRepo.ackCalls, eventRepo.ackID, eventRepo.ackUserID)
		}
	})

	t.Run("any NotFound is normalized to robot event not found", func(t *testing.T) {
		repoErr := apperr.NotFound("other", "other")
		service := newService(&fakeEventRepo{ackErr: repoErr}, &fakeMaterialRepo{}, &fakeFavoriteRepo{})

		_, err := service.Ack(ctx, 42, 9)
		ae := apperr.From(err)
		if apperr.KindOf(err) != apperr.KindNotFound || ae.Name != lang.ErrorRobotEventNotFound || ae.Message != lang.MessageRobotEventNotFound {
			t.Fatalf("error = %v (%q/%q), want 404 robot event not found", apperr.KindOf(err), ae.Name, ae.Message)
		}
	})

	t.Run("internal error is propagated unchanged", func(t *testing.T) {
		wantErr := apperr.Internal(errors.New("ack db boom"))
		service := newService(&fakeEventRepo{ackErr: wantErr}, &fakeMaterialRepo{}, &fakeFavoriteRepo{})

		response, err := service.Ack(ctx, 42, 9)
		if err != wantErr {
			t.Fatalf("err = %v, want exact %v", err, wantErr)
		}
		if apperr.KindOf(err) != apperr.KindInternal {
			t.Fatalf("error kind = %v, want internal", apperr.KindOf(err))
		}
		if response != (dto.AckResponse{}) {
			t.Fatalf("response = %+v, want zero value", response)
		}
	})
}

func keysOf(m map[string]json.RawMessage) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
