package httpserver_test

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"chem-factory/internal/config"
	httpserver "chem-factory/internal/gateway/http"
	"chem-factory/internal/migration"
	authBootstrap "chem-factory/internal/modules/auth/bootstrap"
	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	inventoryBootstrap "chem-factory/internal/modules/inventory/bootstrap"
	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	marketBootstrap "chem-factory/internal/modules/market/bootstrap"
	materialsqlite "chem-factory/internal/modules/material/adapter/sqlite"
	materialBootstrap "chem-factory/internal/modules/material/bootstrap"
	mixerBootstrap "chem-factory/internal/modules/mixer/bootstrap"
	mixersBootstrap "chem-factory/internal/modules/mixers/bootstrap"
	roboteventsBootstrap "chem-factory/internal/modules/robotevents/bootstrap"
	userBootstrap "chem-factory/internal/modules/user/bootstrap"
	"chem-factory/pkg/jwt"
	"chem-factory/utils/sqlite"
)

const (
	smokeSecret           = "smoke-test-secret-key-9f3a7c1e5b2d4f60"
	smokeAllowedOrigin    = "http://allowed.test"
	smokeDisallowedOrigin = "http://evil.test"
)

type smokeEnv struct {
	t      *testing.T
	server *httptest.Server
	client *http.Client
	db     *sqlite.Database
	tokens *jwt.Manager
}

func newSmokeEnv(t *testing.T) *smokeEnv {
	t.Helper()

	dbPath := filepath.Join(t.TempDir(), "test.db")
	cfg := config.Config{
		Host:               "127.0.0.1",
		Port:               8090,
		SecretKey:          smokeSecret,
		DBPath:             dbPath,
		GinMode:            "test",
		CORSAllowedOrigins: []string{smokeAllowedOrigin},
		ShutdownTimeout:    time.Second,
	}

	db, err := sqlite.New(cfg.DBPath)
	if err != nil {
		t.Fatalf("sqlite.New: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("close db: %v", err)
		}
	})

	if err := migration.Run(context.Background(), db); err != nil {
		t.Fatalf("migration.Run: %v", err)
	}

	tokens, err := jwt.NewManager(cfg.SecretKey)
	if err != nil {
		t.Fatalf("jwt.NewManager: %v", err)
	}

	modules := httpserver.Modules{
		User:        userBootstrap.NewModule(db),
		Auth:        authBootstrap.NewModule(db, tokens),
		Inventory:   inventoryBootstrap.NewModule(db),
		Market:      marketBootstrap.NewModule(db),
		Mixer:       mixerBootstrap.NewModule(db),
		Mixers:      mixersBootstrap.NewModule(db),
		RobotEvents: roboteventsBootstrap.NewModule(db),
		Material:    materialBootstrap.NewModule(db),
	}

	srv := httpserver.NewServer(cfg, tokens, modules)
	ts := httptest.NewServer(srv.Handler())
	t.Cleanup(ts.Close)

	return &smokeEnv{
		t:      t,
		server: ts,
		client: ts.Client(),
		db:     db,
		tokens: tokens,
	}
}

func (e *smokeEnv) do(method, path string, body io.Reader, headers map[string]string) (*http.Response, []byte) {
	e.t.Helper()

	req, err := http.NewRequest(method, e.server.URL+path, body)
	if err != nil {
		e.t.Fatalf("new request %s %s: %v", method, path, err)
	}
	for key, value := range headers {
		req.Header.Set(key, value)
	}

	resp, err := e.client.Do(req)
	if err != nil {
		e.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		e.t.Fatalf("read response %s %s: %v", method, path, err)
	}
	return resp, raw
}

func (e *smokeEnv) authHeaders(token string) map[string]string {
	return map[string]string{"Authorization": "Bearer " + token}
}

func (e *smokeEnv) postJSON(path string, payload any, token string) (*http.Response, []byte) {
	e.t.Helper()

	raw, err := json.Marshal(payload)
	if err != nil {
		e.t.Fatalf("marshal payload: %v", err)
	}
	headers := map[string]string{"Content-Type": "application/json"}
	if token != "" {
		headers["Authorization"] = "Bearer " + token
	}
	return e.do(http.MethodPost, path, bytes.NewReader(raw), headers)
}

func (e *smokeEnv) registerAndLogin(username, password string) (uint, string) {
	e.t.Helper()

	resp, raw := e.postJSON("/api/auth/register", map[string]string{
		"username": username,
		"password": password,
	}, "")
	if resp.StatusCode != http.StatusCreated {
		e.t.Fatalf("register status = %d, want 201; body = %s", resp.StatusCode, raw)
	}
	var registerBody struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal(raw, &registerBody); err != nil {
		e.t.Fatalf("decode register body %q: %v", raw, err)
	}
	if registerBody.Message != "registration successful" {
		e.t.Fatalf("register message = %q, want %q", registerBody.Message, "registration successful")
	}

	resp, raw = e.postJSON("/api/auth/login", map[string]string{
		"username": username,
		"password": password,
	}, "")
	if resp.StatusCode != http.StatusOK {
		e.t.Fatalf("login status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	var loginBody struct {
		UserID  uint   `json:"user_id"`
		Token   string `json:"token"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(raw, &loginBody); err != nil {
		e.t.Fatalf("decode login body %q: %v", raw, err)
	}
	if loginBody.UserID == 0 || loginBody.Token == "" {
		e.t.Fatalf("login returned empty identity: %s", raw)
	}
	if loginBody.Message != "login successful" {
		e.t.Fatalf("login message = %q, want %q", loginBody.Message, "login successful")
	}
	return loginBody.UserID, loginBody.Token
}

type smokeErrorEnvelope struct {
	Error   string `json:"error"`
	Message string `json:"message"`
}

func decodeSmokeError(t *testing.T, raw []byte) smokeErrorEnvelope {
	t.Helper()
	var body smokeErrorEnvelope
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatalf("decode error envelope %q: %v", raw, err)
	}
	return body
}

func TestServerSmokeAuthAndSessionFlow(t *testing.T) {
	env := newSmokeEnv(t)

	// Missing Authorization header -> 401 missing token.
	resp, raw := env.do(http.MethodGet, "/api/mixer", nil, nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("GET /api/mixer without token status = %d, want 401; body = %s", resp.StatusCode, raw)
	}
	if got, want := decodeSmokeError(t, raw), (smokeErrorEnvelope{Error: "missing token", Message: "authorization token is required"}); got != want {
		t.Fatalf("missing-token envelope = %+v, want %+v", got, want)
	}

	// A raw JWT without the Bearer scheme -> 401 invalid token.
	rawToken, err := env.tokens.Generate("alice", 1)
	if err != nil {
		t.Fatalf("generate raw token: %v", err)
	}
	resp, raw = env.do(http.MethodGet, "/api/mixer", nil, map[string]string{"Authorization": rawToken})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("GET /api/mixer with raw token status = %d, want 401; body = %s", resp.StatusCode, raw)
	}
	if got, want := decodeSmokeError(t, raw), (smokeErrorEnvelope{Error: "invalid token", Message: "invalid or expired token"}); got != want {
		t.Fatalf("raw-token envelope = %+v, want %+v", got, want)
	}

	// Register -> 201, login -> 200 with token.
	userID, token := env.registerAndLogin("alice", "password123")

	// Wrong password -> uniform 401 invalid credentials.
	resp, raw = env.postJSON("/api/auth/login", map[string]string{
		"username": "alice",
		"password": "wrong-password",
	}, "")
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("login with wrong password status = %d, want 401; body = %s", resp.StatusCode, raw)
	}
	if got, want := decodeSmokeError(t, raw), (smokeErrorEnvelope{Error: "invalid credentials", Message: "invalid credentials"}); got != want {
		t.Fatalf("wrong-password envelope = %+v, want %+v", got, want)
	}

	// GET /api/mixer with Bearer token -> 200 and an untouched nil slice.
	resp, raw = env.do(http.MethodGet, "/api/mixer", nil, env.authHeaders(token))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/mixer with token status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	if got, want := strings.TrimSpace(string(raw)), `{"mixes":null}`; got != want {
		t.Fatalf("empty mixer body = %q, want %q", got, want)
	}

	// GET /api/user/profile -> 200 with the registered user's defaults.
	resp, raw = env.do(http.MethodGet, "/api/user/profile", nil, env.authHeaders(token))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/user/profile status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	var profile struct {
		ID       uint   `json:"id"`
		Username string `json:"username"`
		Balance  int    `json:"balance"`
		XP       int    `json:"xp"`
		Level    int    `json:"level"`
	}
	if err := json.Unmarshal(raw, &profile); err != nil {
		t.Fatalf("decode profile body %q: %v", raw, err)
	}
	if profile.ID != userID || profile.Username != "alice" || profile.Balance != 500 || profile.XP != 0 || profile.Level != 1 {
		t.Fatalf("profile = %+v, want id=%d username=alice balance=500 xp=0 level=1", profile, userID)
	}

	// GET /api/inventory/export -> 200: registration provisioned 10 empty slots,
	// inventory_list is null and top-level slot metadata is present.
	resp, raw = env.do(http.MethodGet, "/api/inventory/export", nil, env.authHeaders(token))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/inventory/export status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	requireJSONKeys(t, raw,
		"slots", "slots_total", "slots_used", "shelves_owned", "next_shelf_cost",
		"slot_upgrade_cost", "balance", "inventory_list")
	requireJSONKeys(t, firstListElement(t, raw, "slots"),
		"slot_index", "capacity", "material_id", "material_name", "amount",
		"material_type", "material_logo", "favorite", "sold_count", "material_price", "date_time", "is_legacy_overfull")
	emptyInv := decodeBody[matrixInventoryResponse](t, raw)
	if emptyInv.InventoryList != nil {
		t.Fatalf("empty inventory list = %+v, want null", emptyInv.InventoryList)
	}
	if emptyInv.SlotsTotal != 10 || emptyInv.SlotsUsed != 0 || emptyInv.ShelvesOwned != 0 ||
		emptyInv.NextShelfCost == nil || *emptyInv.NextShelfCost != 300 || emptyInv.SlotUpgradeCost != 150 || emptyInv.Balance != 500 {
		t.Fatalf("empty inventory metadata = %+v, want 10 slots, 0 used, 0 shelves, next shelf 300, upgrade 150, balance 500", emptyInv)
	}
	if len(emptyInv.Slots) != 10 {
		t.Fatalf("empty inventory slots = %d, want 10", len(emptyInv.Slots))
	}
	for i, slot := range emptyInv.Slots {
		if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.MaterialName != "" ||
			slot.Amount != 0 || slot.MaterialType != "" || string(slot.MaterialLogo) != "null" ||
			slot.Favorite || slot.SoldCount != 0 || slot.MaterialPrice != 0 || slot.DateTime.IsZero() || slot.IsLegacyOverfull {
			t.Fatalf("empty slot %d = %+v, want empty capacity-10 slot with zero meta", i+1, slot)
		}
	}
}

func TestServerSmokeCORS(t *testing.T) {
	env := newSmokeEnv(t)
	_, token := env.registerAndLogin("alice", "password123")

	preflight := func(origin string) (*http.Response, []byte) {
		t.Helper()
		return env.do(http.MethodOptions, "/api/mixer", nil, map[string]string{
			"Origin":                        origin,
			"Access-Control-Request-Method": http.MethodPost,
		})
	}

	// Allowed preflight -> 204 with the CORS headers, without auth or router.
	resp, raw := preflight(smokeAllowedOrigin)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("allowed preflight status = %d, want 204", resp.StatusCode)
	}
	if len(raw) != 0 {
		t.Fatalf("allowed preflight body = %q, want empty", raw)
	}
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != smokeAllowedOrigin {
		t.Fatalf("allowed preflight ACAO = %q, want %q", got, smokeAllowedOrigin)
	}
	if got, want := resp.Header.Get("Access-Control-Allow-Methods"), "GET, POST, PATCH, PUT, DELETE, OPTIONS"; got != want {
		t.Fatalf("allowed preflight ACAM = %q, want %q", got, want)
	}
	if got, want := resp.Header.Get("Access-Control-Allow-Headers"), "Authorization, Content-Type"; got != want {
		t.Fatalf("allowed preflight ACAH = %q, want %q", got, want)
	}
	if !strings.Contains(resp.Header.Get("Vary"), "Origin") {
		t.Fatalf("allowed preflight Vary = %q, want Origin", resp.Header.Get("Vary"))
	}
	if got := resp.Header.Get("Access-Control-Allow-Credentials"); got != "" {
		t.Fatalf("allowed preflight ACA-Credentials = %q, want absent", got)
	}

	// Disallowed preflight -> 204 without any Access-Control-Allow-* header.
	resp, raw = preflight(smokeDisallowedOrigin)
	if resp.StatusCode != http.StatusNoContent {
		t.Fatalf("disallowed preflight status = %d, want 204", resp.StatusCode)
	}
	if len(raw) != 0 {
		t.Fatalf("disallowed preflight body = %q, want empty", raw)
	}
	for _, header := range []string{
		"Access-Control-Allow-Origin",
		"Access-Control-Allow-Methods",
		"Access-Control-Allow-Headers",
		"Access-Control-Allow-Credentials",
	} {
		if got := resp.Header.Get(header); got != "" {
			t.Fatalf("disallowed preflight %s = %q, want absent", header, got)
		}
	}
	if !strings.Contains(resp.Header.Get("Vary"), "Origin") {
		t.Fatalf("disallowed preflight Vary = %q, want Origin", resp.Header.Get("Vary"))
	}

	// Actual GET with an allowed Origin carries ACAO and keeps status/body.
	headers := env.authHeaders(token)
	headers["Origin"] = smokeAllowedOrigin
	resp, raw = env.do(http.MethodGet, "/api/mixer", nil, headers)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("actual allowed GET status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	if got, want := strings.TrimSpace(string(raw)), `{"mixes":null}`; got != want {
		t.Fatalf("actual allowed GET body = %q, want %q", got, want)
	}
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != smokeAllowedOrigin {
		t.Fatalf("actual allowed GET ACAO = %q, want %q", got, smokeAllowedOrigin)
	}
	if !strings.Contains(resp.Header.Get("Vary"), "Origin") {
		t.Fatalf("actual allowed GET Vary = %q, want Origin", resp.Header.Get("Vary"))
	}

	// Actual GET with a disallowed Origin never reflects it.
	headers["Origin"] = smokeDisallowedOrigin
	resp, raw = env.do(http.MethodGet, "/api/mixer", nil, headers)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("actual disallowed GET status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("actual disallowed GET ACAO = %q, want absent", got)
	}
	if !strings.Contains(resp.Header.Get("Vary"), "Origin") {
		t.Fatalf("actual disallowed GET Vary = %q, want Origin", resp.Header.Get("Vary"))
	}

	// CORS wraps the whole engine, so 401 envelopes also carry ACAO when allowed.
	resp, raw = env.do(http.MethodGet, "/api/mixer", nil, map[string]string{"Origin": smokeAllowedOrigin})
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("unauthenticated allowed GET status = %d, want 401; body = %s", resp.StatusCode, raw)
	}
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != smokeAllowedOrigin {
		t.Fatalf("unauthenticated allowed GET ACAO = %q, want %q", got, smokeAllowedOrigin)
	}
}

func TestServerSmokeBindErrors(t *testing.T) {
	env := newSmokeEnv(t)

	wantBody := smokeErrorEnvelope{Error: "invalid request body", Message: "request body is missing or malformed"}

	assertBindError := func(name string, resp *http.Response, raw []byte) {
		t.Helper()
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("%s status = %d, want 400; body = %s", name, resp.StatusCode, raw)
		}
		if got := decodeSmokeError(t, raw); got != wantBody {
			t.Fatalf("%s envelope = %+v, want %+v", name, got, wantBody)
		}
	}

	headers := map[string]string{"Content-Type": "application/json"}

	// Malformed JSON -> 400 invalid request body envelope.
	resp, raw := env.do(http.MethodPost, "/api/auth/login", strings.NewReader(`{"username":`), headers)
	assertBindError("malformed JSON", resp, raw)

	// Empty body -> 400 invalid request body envelope.
	resp, raw = env.do(http.MethodPost, "/api/auth/login", nil, headers)
	assertBindError("empty body", resp, raw)

	// Bodies larger than 1 MiB fail in binding with 400, never 500.
	oversized := `{"username":"alice","password":"` + strings.Repeat("a", 1<<20) + `"}`
	if len(oversized) <= 1<<20 {
		t.Fatalf("test body length = %d, want > %d", len(oversized), 1<<20)
	}
	resp, raw = env.do(http.MethodPost, "/api/auth/login", strings.NewReader(oversized), headers)
	assertBindError("oversized body", resp, raw)
}

func TestServerSmokeAdminBuyAndMixFlow(t *testing.T) {
	env := newSmokeEnv(t)
	userID, token := env.registerAndLogin("alice", "password123")

	// Seed two raw materials (valid type + canonical logo) and one admin
	// (user_id NULL) market listing.
	water := materialsqlite.Material{Name: "smoke_water", Price: 5, Type: "liquid", Logo: materialLogoJSON(t, "smoke_water")}
	if err := env.db.DB().Create(&water).Error; err != nil {
		t.Fatalf("create water material: %v", err)
	}
	dirt := materialsqlite.Material{Name: "smoke_dirt", Price: 15, Type: "solid", Logo: materialLogoJSON(t, "smoke_dirt")}
	if err := env.db.DB().Create(&dirt).Error; err != nil {
		t.Fatalf("create dirt material: %v", err)
	}
	listing := marketsqlite.Market{
		MaterialID: water.ID,
		Amount:     5,
		DateTime:   time.Now(),
	}
	if err := env.db.DB().Create(&listing).Error; err != nil {
		t.Fatalf("create admin listing: %v", err)
	}
	// Registration provisioned slot 1..10; seed 4 dirt into slot 1 directly.
	if err := env.db.DB().Model(&inventorysqlite.InventorySlot{}).
		Where("user_id = ? AND slot_index = ?", userID, 1).
		Updates(map[string]any{"material_id": dirt.ID, "amount": 4}).Error; err != nil {
		t.Fatalf("create dirt inventory slot: %v", err)
	}

	// Buy 2 water from the admin listing.
	resp, raw := env.postJSON("/api/market/buy", map[string]any{
		"market_id": listing.ID,
		"amount":    2,
	}, token)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/market/buy status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	var buyBody struct {
		Message    string `json:"message"`
		MaterialID uint   `json:"material_id"`
		Amount     int    `json:"amount"`
		SoldCount  int    `json:"sold_count"`
		Favorite   bool   `json:"favorite"`
	}
	if err := json.Unmarshal(raw, &buyBody); err != nil {
		t.Fatalf("decode buy body %q: %v", raw, err)
	}
	if buyBody.Message != "purchase completed successfully" || buyBody.MaterialID != water.ID ||
		buyBody.Amount != 2 || buyBody.SoldCount != 2 || buyBody.Favorite {
		t.Fatalf("buy body = %+v, want message, material_id=%d amount=2 sold_count=2 favorite=false", buyBody, water.ID)
	}

	type inventoryItem struct {
		MaterialID   uint   `json:"material_id"`
		MaterialName string `json:"material_name"`
		Amount       int    `json:"amount"`
	}
	inventoryByMaterial := func() map[uint]inventoryItem {
		t.Helper()
		resp, raw := env.do(http.MethodGet, "/api/inventory/export", nil, env.authHeaders(token))
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("GET /api/inventory/export status = %d, want 200; body = %s", resp.StatusCode, raw)
		}
		var body struct {
			InventoryList []inventoryItem `json:"inventory_list"`
		}
		if err := json.Unmarshal(raw, &body); err != nil {
			t.Fatalf("decode inventory body %q: %v", raw, err)
		}
		byMaterial := make(map[uint]inventoryItem, len(body.InventoryList))
		for _, item := range body.InventoryList {
			byMaterial[item.MaterialID] = item
		}
		return byMaterial
	}

	afterBuy := inventoryByMaterial()
	if len(afterBuy) != 2 {
		t.Fatalf("inventory after buy has %d materials, want 2: %+v", len(afterBuy), afterBuy)
	}
	if got := afterBuy[water.ID]; got.Amount != 2 || got.MaterialName != "smoke_water" {
		t.Fatalf("water inventory after buy = %+v, want amount=2 name=smoke_water", got)
	}
	if got := afterBuy[dirt.ID]; got.Amount != 4 {
		t.Fatalf("dirt inventory after buy = %+v, want amount=4", got)
	}

	// Mix 1 dirt + 1 water, passing the ingredient IDs in reverse order to
	// exercise the server-side normalization.
	resp, raw = env.postJSON("/api/mixer", map[string]any{
		"first_ingredient_id":  dirt.ID,
		"second_ingredient_id": water.ID,
		"amount":               1,
	}, token)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("POST /api/mixer status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	var mixBody struct {
		ID                   uint            `json:"id"`
		UserID               uint            `json:"user_id"`
		FirstIngredientID    uint            `json:"first_ingredient_id"`
		SecondIngredientID   uint            `json:"second_ingredient_id"`
		Username             string          `json:"username"`
		MaterialName         string          `json:"material_name"`
		FirstIngredientName  string          `json:"first_ingredient_name"`
		SecondIngredientName string          `json:"second_ingredient_name"`
		Amount               int             `json:"amount"`
		RemainingSeconds     int             `json:"remaining_seconds"`
		IsNew                bool            `json:"is_new"`
		MixerID              *uint           `json:"mixer_id"`
		DurationSeconds      int             `json:"duration_seconds"`
		ReadyAt              time.Time       `json:"ready_at"`
		MaterialID           uint            `json:"material_id"`
		MaterialType         string          `json:"material_type"`
		MaterialLogo         json.RawMessage `json:"material_logo"`
		Favorite             bool            `json:"favorite"`
		SoldCount            int             `json:"sold_count"`
		Message              string          `json:"message"`
	}
	if err := json.Unmarshal(raw, &mixBody); err != nil {
		t.Fatalf("decode mix body %q: %v", raw, err)
	}
	if mixBody.ID == 0 || mixBody.UserID != userID {
		t.Fatalf("mix identity = %+v, want non-zero id and user_id=%d", mixBody, userID)
	}
	if mixBody.FirstIngredientID != water.ID || mixBody.SecondIngredientID != dirt.ID {
		t.Fatalf("mix ingredients = (%d, %d), want normalized (%d, %d)",
			mixBody.FirstIngredientID, mixBody.SecondIngredientID, water.ID, dirt.ID)
	}
	if mixBody.Amount != 1 || mixBody.Username != "alice" || mixBody.MaterialName != "" || !mixBody.IsNew {
		t.Fatalf("mix body = %+v, want amount=1 username=alice undiscovered material", mixBody)
	}
	if mixBody.FirstIngredientName != "smoke_water" || mixBody.SecondIngredientName != "smoke_dirt" {
		t.Fatalf("mix ingredient names = (%q, %q), want (smoke_water, smoke_dirt)",
			mixBody.FirstIngredientName, mixBody.SecondIngredientName)
	}
	if mixBody.RemainingSeconds <= 0 || mixBody.RemainingSeconds > 30 {
		t.Fatalf("mix remaining_seconds = %d, want 0 < remaining <= 30", mixBody.RemainingSeconds)
	}
	if mixBody.Message != "materials are mixing" {
		t.Fatalf("mix message = %q, want %q", mixBody.Message, "materials are mixing")
	}
	// The provisioned mixer slot 1 took the mix with the 30s discovery duration
	// and zero meta for the unnamed recipe.
	if mixBody.MixerID == nil || mixBody.DurationSeconds != 30 || mixBody.ReadyAt.IsZero() ||
		mixBody.MaterialID != 0 || mixBody.MaterialType != "" || string(mixBody.MaterialLogo) != "null" ||
		mixBody.Favorite || mixBody.SoldCount != 0 {
		t.Fatalf("mix new fields = %+v, want owned mixer, duration 30, ready_at set and unnamed zero meta", mixBody)
	}

	// GET /api/mixer lists the new mix.
	resp, raw = env.do(http.MethodGet, "/api/mixer", nil, env.authHeaders(token))
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("GET /api/mixer status = %d, want 200; body = %s", resp.StatusCode, raw)
	}
	var mixesBody struct {
		Mixes []struct {
			ID uint `json:"id"`
		} `json:"mixes"`
	}
	if err := json.Unmarshal(raw, &mixesBody); err != nil {
		t.Fatalf("decode mixes body %q: %v", raw, err)
	}
	if len(mixesBody.Mixes) != 1 || mixesBody.Mixes[0].ID != mixBody.ID {
		t.Fatalf("mixes = %+v, want single mix id=%d", mixesBody.Mixes, mixBody.ID)
	}

	// Both ingredients were consumed by one.
	afterMix := inventoryByMaterial()
	if len(afterMix) != 2 {
		t.Fatalf("inventory after mix has %d materials, want 2: %+v", len(afterMix), afterMix)
	}
	if got := afterMix[water.ID]; got.Amount != 1 {
		t.Fatalf("water inventory after mix = %+v, want amount=1", got)
	}
	if got := afterMix[dirt.ID]; got.Amount != 3 {
		t.Fatalf("dirt inventory after mix = %+v, want amount=3", got)
	}
}
