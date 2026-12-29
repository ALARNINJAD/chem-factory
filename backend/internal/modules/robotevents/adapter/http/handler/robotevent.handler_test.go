package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/modules/robotevents/core/dto"
	"chem-factory/internal/modules/robotevents/core/port"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

type requestMarker struct{}

type fakeRobotEventService struct {
	calls []string

	lastCtx          context.Context
	lastUserID       uint
	lastIncludeAcked bool
	lastEventID      uint

	listResp dto.EventsResponse
	listErr  error
	ackResp  dto.AckResponse
	ackErr   error
}

func (f *fakeRobotEventService) List(ctx context.Context, userID uint, includeAcked bool) (dto.EventsResponse, error) {
	f.calls = append(f.calls, "List")
	f.lastCtx = ctx
	f.lastUserID = userID
	f.lastIncludeAcked = includeAcked
	if f.listErr != nil {
		return dto.EventsResponse{}, f.listErr
	}
	return f.listResp, nil
}

func (f *fakeRobotEventService) Ack(ctx context.Context, userID, eventID uint) (dto.AckResponse, error) {
	f.calls = append(f.calls, "Ack")
	f.lastCtx = ctx
	f.lastUserID = userID
	f.lastEventID = eventID
	if f.ackErr != nil {
		return dto.AckResponse{}, f.ackErr
	}
	return f.ackResp, nil
}

var _ port.RobotEventService = (*fakeRobotEventService)(nil)

func newTestRouter(service port.RobotEventService) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	h := NewRobotEventHandler(service)
	events := router.Group("/api/robot-events", func(c *gin.Context) {
		c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), requestMarker{}, "request-context"))
		c.Set("user_id", uint(42))
		c.Next()
	})
	events.GET("", h.List)
	events.PATCH("/:id/ack", h.Ack)
	return router
}

func performRequest(router http.Handler, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func sortedKeys(m map[string]json.RawMessage) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

func TestRobotEventHandlerListEmptyEvents(t *testing.T) {
	service := &fakeRobotEventService{}
	rec := performRequest(newTestRouter(service), http.MethodGet, "/api/robot-events", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
	}
	if got, want := strings.TrimSpace(rec.Body.String()), `{"events":null}`; got != want {
		t.Fatalf("body = %s, want %s", got, want)
	}
	if !reflect.DeepEqual(service.calls, []string{"List"}) {
		t.Fatalf("service calls = %v, want [List]", service.calls)
	}
	if service.lastUserID != 42 {
		t.Fatalf("userID = %d, want 42", service.lastUserID)
	}
	if service.lastIncludeAcked {
		t.Fatal("includeAcked = true, want false by default")
	}
	if got := service.lastCtx.Value(requestMarker{}); got != "request-context" {
		t.Fatalf("service context marker = %v, want request-context", got)
	}
}

func TestRobotEventHandlerListIncludeAcknowledgedQuery(t *testing.T) {
	cases := []struct {
		name      string
		rawQuery  string
		wantAcked bool
	}{
		{"absent", "", false},
		{"empty value", "include_acknowledged=", false},
		{"true", "include_acknowledged=true", true},
		{"uppercase TRUE", "include_acknowledged=TRUE", true},
		{"mixed case True", "include_acknowledged=True", true},
		{"surrounding spaces", "include_acknowledged=%20true%20", true},
		{"surrounding tabs", "include_acknowledged=%09true%09", true},
		{"false", "include_acknowledged=false", false},
		{"zero one", "include_acknowledged=1", false},
		{"yes", "include_acknowledged=yes", false},
		{"truee", "include_acknowledged=truee", false},
		{"tr", "include_acknowledged=tr", false},
		{"unrelated params only", "foo=bar", false},
		{"first value wins", "include_acknowledged=false&include_acknowledged=true", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service := &fakeRobotEventService{}
			path := "/api/robot-events"
			if tc.rawQuery != "" {
				path += "?" + tc.rawQuery
			}
			rec := performRequest(newTestRouter(service), http.MethodGet, path, "")
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d (body %s)", rec.Code, http.StatusOK, rec.Body.String())
			}
			if got, want := strings.TrimSpace(rec.Body.String()), `{"events":null}`; got != want {
				t.Fatalf("body = %s, want %s", got, want)
			}
			if !reflect.DeepEqual(service.calls, []string{"List"}) {
				t.Fatalf("service calls = %v, want [List]", service.calls)
			}
			if service.lastIncludeAcked != tc.wantAcked {
				t.Fatalf("includeAcked = %v, want %v", service.lastIncludeAcked, tc.wantAcked)
			}
			if service.lastUserID != 42 {
				t.Fatalf("userID = %d, want 42", service.lastUserID)
			}
			if got := service.lastCtx.Value(requestMarker{}); got != "request-context" {
				t.Fatalf("service context marker = %v, want request-context", got)
			}
		})
	}
}

func TestRobotEventHandlerListSuccessJSON(t *testing.T) {
	createdAt := time.Date(2026, 12, 25, 11, 0, 0, 0, time.UTC)
	ackedAt := createdAt.Add(5 * time.Second)
	var logo pkgdto.LogoGrid
	for r := range logo {
		for c := range logo[r] {
			logo[r][c] = "#7c5cff"
		}
	}
	meta := func() pkgdto.MaterialMeta {
		l := logo
		return pkgdto.MaterialMeta{MaterialType: "solid", MaterialLogo: &l, Favorite: true, SoldCount: 12, MaterialPrice: 155}
	}
	service := &fakeRobotEventService{listResp: dto.EventsResponse{Events: []dto.EventItem{
		{
			ID: 9, MaterialID: 7, MaterialName: "weed", MaterialMeta: meta(),
			Amount: 2, Price: 155, MarketID: 14, CreatedAt: createdAt,
		},
		{
			ID: 10, MaterialID: 7, MaterialName: "weed", MaterialMeta: meta(),
			Amount: 1, Price: 155, MarketID: 15, CreatedAt: createdAt, AcknowledgedAt: &ackedAt,
		},
	}}}

	rec := performRequest(newTestRouter(service), http.MethodGet, "/api/robot-events?include_acknowledged=true", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d (body %s)", rec.Code, http.StatusOK, rec.Body.String())
	}

	var top map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &top); err != nil {
		t.Fatalf("response is not valid JSON: %v (body %s)", err, rec.Body.String())
	}
	if len(top) != 1 || top["events"] == nil {
		t.Fatalf("top-level keys = %v, want exactly [events]", sortedKeys(top))
	}
	var rawEvents []map[string]json.RawMessage
	if err := json.Unmarshal(top["events"], &rawEvents); err != nil {
		t.Fatalf("events is not an array: %v", err)
	}
	if len(rawEvents) != 2 {
		t.Fatalf("events length = %d, want 2", len(rawEvents))
	}

	wantKeys := []string{
		"acknowledged_at", "amount", "created_at", "favorite", "id", "market_id",
		"material_id", "material_logo", "material_name", "material_price", "material_type", "price", "sold_count",
	}
	for i, item := range rawEvents {
		if got := sortedKeys(item); !reflect.DeepEqual(got, wantKeys) {
			t.Errorf("event[%d] keys = %v, want %v", i, got, wantKeys)
		}
	}

	type eventJSON struct {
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
	var first, second eventJSON
	if err := json.Unmarshal([]byte(mustJSON(t, rawEvents[0])), &first); err != nil {
		t.Fatalf("unmarshal first event: %v", err)
	}
	if err := json.Unmarshal([]byte(mustJSON(t, rawEvents[1])), &second); err != nil {
		t.Fatalf("unmarshal second event: %v", err)
	}

	if first.ID != 9 || first.MaterialID != 7 || first.MaterialName != "weed" || first.MaterialType != "solid" {
		t.Errorf("first identity = %+v", first)
	}
	if first.MaterialLogo == nil || *first.MaterialLogo != logo {
		t.Errorf("first material_logo = %v, want grid", first.MaterialLogo)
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
	if second.ID != 10 || second.MarketID != 15 || second.Amount != 1 {
		t.Errorf("second fields = %+v", second)
	}
	if second.AcknowledgedAt == nil || *second.AcknowledgedAt != "2026-12-25T11:00:05Z" {
		t.Errorf("second acknowledged_at = %v, want 2026-12-25T11:00:05Z", second.AcknowledgedAt)
	}
}

func mustJSON(t *testing.T, m map[string]json.RawMessage) string {
	t.Helper()
	b, err := json.Marshal(m)
	if err != nil {
		t.Fatalf("re-marshal map: %v", err)
	}
	return string(b)
}

func TestRobotEventHandlerListServiceErrorsUseEnvelope(t *testing.T) {
	internalErr := apperr.Internal(errors.New("secret db detail"))
	cases := []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "material not found",
			err:        apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound),
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"material not found","message":"material not found"}`,
		},
		{
			name:       "internal error is generic",
			err:        internalErr,
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":"unexpected error","message":"an unexpected error occurred"}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service := &fakeRobotEventService{listErr: tc.err}
			rec := performRequest(newTestRouter(service), http.MethodGet, "/api/robot-events", "")
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tc.wantBody {
				t.Fatalf("body = %s, want %s", got, tc.wantBody)
			}
			if strings.Contains(rec.Body.String(), "secret") {
				t.Fatalf("body leaks internal cause: %s", rec.Body.String())
			}
			if !reflect.DeepEqual(service.calls, []string{"List"}) {
				t.Fatalf("service calls = %v, want [List]", service.calls)
			}
		})
	}
}

func TestRobotEventHandlerAckSuccess(t *testing.T) {
	ackedAt := time.Date(2026, 12, 25, 11, 0, 5, 0, time.UTC)
	service := &fakeRobotEventService{ackResp: dto.AckResponse{
		Message:        lang.MessageRobotEventAcknowledged,
		ID:             9,
		AcknowledgedAt: ackedAt,
	}}
	rec := performRequest(newTestRouter(service), http.MethodPatch, "/api/robot-events/9/ack", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d (body %s)", rec.Code, http.StatusOK, rec.Body.String())
	}
	want := `{"message":"robot event acknowledged","id":9,"acknowledged_at":"2026-12-25T11:00:05Z"}`
	if got := strings.TrimSpace(rec.Body.String()); got != want {
		t.Fatalf("body = %s, want %s", got, want)
	}
	if !reflect.DeepEqual(service.calls, []string{"Ack"}) {
		t.Fatalf("service calls = %v, want [Ack]", service.calls)
	}
	if service.lastUserID != 42 {
		t.Fatalf("userID = %d, want 42", service.lastUserID)
	}
	if service.lastEventID != 9 {
		t.Fatalf("eventID = %d, want 9", service.lastEventID)
	}
	if got := service.lastCtx.Value(requestMarker{}); got != "request-context" {
		t.Fatalf("service context marker = %v, want request-context", got)
	}

	t.Run("body is ignored and never bound", func(t *testing.T) {
		service := &fakeRobotEventService{ackResp: dto.AckResponse{
			Message:        lang.MessageRobotEventAcknowledged,
			ID:             9,
			AcknowledgedAt: ackedAt,
		}}
		rec := performRequest(newTestRouter(service), http.MethodPatch, "/api/robot-events/9/ack", `{"id":`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d (body %s)", rec.Code, http.StatusOK, rec.Body.String())
		}
		if !reflect.DeepEqual(service.calls, []string{"Ack"}) {
			t.Fatalf("service calls = %v, want [Ack]", service.calls)
		}
	})
}

func TestRobotEventHandlerAckInvalidID(t *testing.T) {
	ids := []string{"abc", "0", "-1", "1.5", "1a", "%201", "0x10", "999999999999999999999999999999"}
	for _, id := range ids {
		t.Run("id="+id, func(t *testing.T) {
			service := &fakeRobotEventService{}
			rec := performRequest(newTestRouter(service), http.MethodPatch, "/api/robot-events/"+id+"/ack", "")
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want %d (body %s)", rec.Code, http.StatusBadRequest, rec.Body.String())
			}
			want := `{"error":"invalid event id","message":"event id must be a positive number"}`
			if got := strings.TrimSpace(rec.Body.String()); got != want {
				t.Fatalf("body = %s, want %s", got, want)
			}
			if len(service.calls) != 0 {
				t.Fatalf("service calls = %v, want none", service.calls)
			}
			if service.lastUserID != 0 || service.lastEventID != 0 {
				t.Fatalf("service got user=%d event=%d, want no call", service.lastUserID, service.lastEventID)
			}
		})
	}
}

func TestRobotEventHandlerAckServiceErrorsUseEnvelope(t *testing.T) {
	cases := []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "robot event not found",
			err:        apperr.NotFound(lang.ErrorRobotEventNotFound, lang.MessageRobotEventNotFound),
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"robot event not found","message":"robot event not found"}`,
		},
		{
			name:       "internal error is generic",
			err:        apperr.Internal(errors.New("secret ack detail")),
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":"unexpected error","message":"an unexpected error occurred"}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service := &fakeRobotEventService{ackErr: tc.err}
			rec := performRequest(newTestRouter(service), http.MethodPatch, "/api/robot-events/9/ack", "")
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tc.wantBody {
				t.Fatalf("body = %s, want %s", got, tc.wantBody)
			}
			if strings.Contains(rec.Body.String(), "secret") {
				t.Fatalf("body leaks internal cause: %s", rec.Body.String())
			}
			if !reflect.DeepEqual(service.calls, []string{"Ack"}) {
				t.Fatalf("service calls = %v, want [Ack]", service.calls)
			}
			if service.lastUserID != 42 || service.lastEventID != 9 {
				t.Fatalf("service got user=%d event=%d, want 42/9", service.lastUserID, service.lastEventID)
			}
		})
	}
}
