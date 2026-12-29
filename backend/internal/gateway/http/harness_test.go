package httpserver_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	jwtlib "github.com/golang-jwt/jwt/v4"
	"golang.org/x/crypto/bcrypt"
	"gorm.io/gorm"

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
	materialdomain "chem-factory/internal/modules/material/domain"
	mixersqlite "chem-factory/internal/modules/mixer/adapter/sqlite"
	mixerBootstrap "chem-factory/internal/modules/mixer/bootstrap"
	mixersmodsqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	mixersBootstrap "chem-factory/internal/modules/mixers/bootstrap"
	roboteventsBootstrap "chem-factory/internal/modules/robotevents/bootstrap"
	usersqlite "chem-factory/internal/modules/user/adapter/sqlite"
	userBootstrap "chem-factory/internal/modules/user/bootstrap"
	userdomain "chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/hash"
	"chem-factory/pkg/jwt"
	"chem-factory/utils/sqlite"
)

const (
	testSecretKey        = "matrix-integration-secret-7c1f9a2e4b6d8f0a1c3e5b7d"
	testAllowedOrigin    = "http://allowed.test"
	testDisallowedOrigin = "http://evil.test"

	errInvalidBody       = "invalid request body"
	msgInvalidBody       = "request body is missing or malformed"
	errInvalidToken      = "invalid token"
	msgInvalidToken      = "invalid or expired token"
	errMissingToken      = "missing token"
	msgMissingToken      = "authorization token is required"
	errInvalidCredential = "invalid credentials"
)

// testApp is a self-contained HTTP server backed by a migrated temp SQLite DB.
type testApp struct {
	t      *testing.T
	cfg    config.Config
	srv    *httptest.Server
	client *http.Client
	db     *sqlite.Database
	tokens *jwt.Manager
	// market is the wired market module (handler + Workshop settler). Tests
	// invoke Settler directly; no background worker runs in tests.
	market marketBootstrap.Module
}

func newTestApp(t *testing.T) *testApp {
	t.Helper()
	return newTestAppWithOrigins(t, []string{testAllowedOrigin})
}

func newTestAppWithOrigins(t *testing.T, origins []string) *testApp {
	t.Helper()

	dbPath := filepath.Join(t.TempDir(), "test.db")
	cfg := config.Config{
		Host:               "127.0.0.1",
		Port:               8090,
		SecretKey:          testSecretKey,
		DBPath:             dbPath,
		GinMode:            "test",
		CORSAllowedOrigins: origins,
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

	marketModule := marketBootstrap.NewModule(db)

	modules := httpserver.Modules{
		User:        userBootstrap.NewModule(db),
		Auth:        authBootstrap.NewModule(db, tokens),
		Inventory:   inventoryBootstrap.NewModule(db),
		Market:      marketModule,
		Mixer:       mixerBootstrap.NewModule(db),
		Mixers:      mixersBootstrap.NewModule(db),
		RobotEvents: roboteventsBootstrap.NewModule(db),
		Material:    materialBootstrap.NewModule(db),
	}

	ts := httptest.NewServer(httpserver.NewServer(cfg, tokens, modules).Handler())
	// Cleanups are LIFO: the server closes before the database.
	t.Cleanup(ts.Close)

	return &testApp{t: t, cfg: cfg, srv: ts, client: ts.Client(), db: db, tokens: tokens, market: marketModule}
}

// --- HTTP helpers -----------------------------------------------------------

func (a *testApp) doReq(req *http.Request) (*http.Response, []byte) {
	a.t.Helper()
	resp, err := a.client.Do(req)
	if err != nil {
		a.t.Fatalf("%s %s: %v", req.Method, req.URL.Path, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		a.t.Fatalf("read response %s %s: %v", req.Method, req.URL.Path, err)
	}
	return resp, raw
}

func (a *testApp) do(method, path string, body io.Reader, headers map[string]string) (*http.Response, []byte) {
	a.t.Helper()
	req, err := http.NewRequest(method, a.srv.URL+path, body)
	if err != nil {
		a.t.Fatalf("new request %s %s: %v", method, path, err)
	}
	for key, value := range headers {
		req.Header.Set(key, value)
	}
	return a.doReq(req)
}

func (a *testApp) doJSON(method, path string, payload any, token string) (*http.Response, []byte) {
	a.t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		a.t.Fatalf("marshal payload %T: %v", payload, err)
	}
	headers := map[string]string{"Content-Type": "application/json"}
	if token != "" {
		headers["Authorization"] = "Bearer " + token
	}
	return a.do(method, path, bytes.NewReader(raw), headers)
}

func (a *testApp) get(path, token string) (*http.Response, []byte) {
	a.t.Helper()
	var headers map[string]string
	if token != "" {
		headers = map[string]string{"Authorization": "Bearer " + token}
	}
	return a.do(http.MethodGet, path, nil, headers)
}

func (a *testApp) post(path string, payload any, token string) (*http.Response, []byte) {
	a.t.Helper()
	return a.doJSON(http.MethodPost, path, payload, token)
}

func (a *testApp) patch(path string, payload any, token string) (*http.Response, []byte) {
	a.t.Helper()
	return a.doJSON(http.MethodPatch, path, payload, token)
}

// registerAndLogin creates a user through the public API and returns its id
// and a freshly issued token.
func (a *testApp) registerAndLogin(username, password string) (uint, string) {
	a.t.Helper()
	resp, raw := a.post("/api/auth/register", map[string]string{"username": username, "password": password}, "")
	if resp.StatusCode != http.StatusCreated {
		a.t.Fatalf("register %q status = %d, want 201; body = %s", username, resp.StatusCode, raw)
	}
	resp, raw = a.post("/api/auth/login", map[string]string{"username": username, "password": password}, "")
	if resp.StatusCode != http.StatusOK {
		a.t.Fatalf("login %q status = %d, want 200; body = %s", username, resp.StatusCode, raw)
	}
	var body struct {
		UserID  uint   `json:"user_id"`
		Token   string `json:"token"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		a.t.Fatalf("decode login body %q: %v", raw, err)
	}
	if body.UserID == 0 || body.Token == "" || body.Message != "login successful" {
		a.t.Fatalf("login body = %+v, want non-zero user_id, token and login message", body)
	}
	return body.UserID, body.Token
}

// --- Decoding and assertion helpers ----------------------------------------

type errorEnvelope struct {
	Error   string `json:"error"`
	Message string `json:"message"`
}

func decodeBody[T any](t *testing.T, raw []byte) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatalf("decode body %q: %v", raw, err)
	}
	return v
}

func requireStatus(t *testing.T, resp *http.Response, raw []byte, want int) {
	t.Helper()
	if resp.StatusCode != want {
		t.Fatalf("%s %s: status = %d, want %d; body = %s",
			resp.Request.Method, resp.Request.URL.Path, resp.StatusCode, want, raw)
	}
}

// requireError asserts the exact status and the exact two-key error envelope
// {"error": ..., "message": ...}.
func requireError(t *testing.T, resp *http.Response, raw []byte, wantStatus int, wantErr, wantMsg string) {
	t.Helper()
	requireStatus(t, resp, raw, wantStatus)
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("error body is not a JSON object: %q: %v", raw, err)
	}
	if keys := sortedKeys(fields); !reflect.DeepEqual(keys, []string{"error", "message"}) {
		t.Fatalf("error envelope keys = %v, want [error message]; body = %s", keys, raw)
	}
	got := decodeBody[errorEnvelope](t, raw)
	if got.Error != wantErr || got.Message != wantMsg {
		t.Fatalf("error envelope = %+v, want {Error:%q Message:%q}", got, wantErr, wantMsg)
	}
}

func requireExactBody(t *testing.T, raw []byte, want string) {
	t.Helper()
	if got := strings.TrimSpace(string(raw)); got != want {
		t.Fatalf("body = %s, want %s", got, want)
	}
}

// requireSingleJSONObject asserts the body holds exactly one JSON object with
// no trailing data (catches double-written responses).
func requireSingleJSONObject(t *testing.T, raw []byte) {
	t.Helper()
	dec := json.NewDecoder(bytes.NewReader(raw))
	var obj map[string]json.RawMessage
	if err := dec.Decode(&obj); err != nil {
		t.Fatalf("body is not a JSON object: %q: %v", raw, err)
	}
	var trailing json.RawMessage
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		t.Fatalf("body contains trailing data after the first JSON object: %q", raw)
	}
}

func requireJSONKeys(t *testing.T, raw []byte, want ...string) {
	t.Helper()
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("body is not a JSON object: %q: %v", raw, err)
	}
	got := sortedKeys(obj)
	sort.Strings(want)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("JSON keys = %v, want %v; body = %s", got, want, raw)
	}
}

// firstListElement returns the first raw element of a JSON array field so its
// object keys can be asserted with requireJSONKeys.
func firstListElement(t *testing.T, raw []byte, field string) json.RawMessage {
	t.Helper()
	var wrapper map[string]json.RawMessage
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		t.Fatalf("decode %q field of %s: %v", field, raw, err)
	}
	fieldRaw, ok := wrapper[field]
	if !ok {
		t.Fatalf("field %q is missing in %s", field, raw)
	}
	var list []json.RawMessage
	if err := json.Unmarshal(fieldRaw, &list); err != nil {
		t.Fatalf("field %q is not a JSON array in %s: %v", field, raw, err)
	}
	if len(list) == 0 {
		t.Fatalf("field %q is empty in %s", field, raw)
	}
	return list[0]
}

func sortedKeys(m map[string]json.RawMessage) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}

// --- Fixture seeding (repositories/GORM directly) ---------------------------
//
// Gameplay fixture rules (03 §5.1/§9 W-HARNESS):
//   - Users are always created through UserRepo.Add (or the public register
//     API) so the starting game state is provisioned atomically: 10 empty
//     inventory slots (capacity 10), a market_slots row (total 10) and mixer
//     slot 1 (tier 0). Never insert a users row with raw GORM in fixtures: a
//     half-created player has zero slots and export would show no slots.
//   - Materials always carry a valid Type (water=liquid, warm_air=gas, anything
//     else=solid), a canonical DefaultLogo(name) JSON grid and SoldCount.
//   - Inventory fixtures fill inventory_slots (never the legacy inventory
//     table) through InventoryRepo.AddToSlots inside a transaction, or via
//     setSlot when a test needs a specific slot layout.
//   - seedTestFixtures inserts legacy mixes (mixer_id NULL, duration_seconds
//     0): they occupy no mixer and use the effective-duration fallback. Tests
//     that need an active mixer use insertActiveMix with a dedicated mixer.

type fixtures struct {
	aliceID, bobID, carolID          uint
	aliceToken, bobToken, carolToken string
	waterID, dirtID, mudID           uint
	mixReadyID                       uint
	mixPendingID                     uint
	mixUndiscoveredID                uint
	mixBobID                         uint
	adminWaterID                     uint
	aliceMudID                       uint
	bobMudID                         uint
	carolWaterID                     uint
}

func newSeededApp(t *testing.T) (*testApp, *fixtures) {
	t.Helper()
	app := newTestApp(t)
	return app, seedTestFixtures(t, app)
}

// seedTestFixtures inserts the shared fixture set from docs/design/02 §5:
// alice (registered, balance 500), bob (100), carol (50); water/dirt/mud;
// inventories; four mixes relative to now; four market listings.
func seedTestFixtures(t *testing.T, app *testApp) *fixtures {
	t.Helper()
	f := &fixtures{}

	f.aliceID, f.aliceToken = app.registerAndLogin("alice", "password123")
	// One cheap bcrypt hash shared by direct-inserted users keeps tests fast.
	hashPwd, err := hash.New(bcrypt.MinCost).HashPassword("password")
	if err != nil {
		t.Fatalf("hash password: %v", err)
	}
	bob := app.insertUser("bob", hashPwd, 100, 0, 1)
	carol := app.insertUser("carol", hashPwd, 50, 0, 1)
	f.bobID, f.carolID = bob.ID, carol.ID
	f.bobToken = app.tokenFor(bob)
	f.carolToken = app.tokenFor(carol)

	water := app.insertMaterial("water", 5, nil, nil, nil, nil)
	dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
	f.waterID, f.dirtID = water.ID, dirt.ID
	mud := app.insertMaterial("mud", 100, &f.aliceID, &water.ID, &dirt.ID, ptrInt(30))
	f.mudID = mud.ID

	app.insertInventory(f.aliceID, f.waterID, 10)
	app.insertInventory(f.aliceID, f.dirtID, 4)
	app.insertInventory(f.aliceID, f.mudID, 2)
	app.insertInventory(f.bobID, f.waterID, 1)
	app.insertInventory(f.bobID, f.mudID, 2)

	// Legacy mixes (no mixer_id, duration_seconds 0): they occupy no mixer so
	// every seeded user still owns a free mixer slot 1 for new mixes, and their
	// timer falls back to the named material's mix_time (mud: 30s) or the 30s
	// discovery duration for the unnamed water+water recipe.
	now := time.Now()
	f.mixReadyID = app.insertMix(f.aliceID, f.waterID, f.dirtID, 2, now.Add(-2*time.Minute)).ID
	f.mixPendingID = app.insertMix(f.aliceID, f.waterID, f.dirtID, 1, now.Add(time.Hour)).ID
	f.mixUndiscoveredID = app.insertMix(f.aliceID, f.waterID, f.waterID, 1, now.Add(-2*time.Minute)).ID
	f.mixBobID = app.insertMix(f.bobID, f.waterID, f.dirtID, 1, now.Add(-2*time.Minute)).ID

	f.adminWaterID = app.insertMarket(nil, f.waterID, 5).ID
	f.aliceMudID = app.insertMarket(&f.aliceID, f.mudID, 3).ID
	f.bobMudID = app.insertMarket(&f.bobID, f.mudID, 2).ID
	f.carolWaterID = app.insertMarket(&f.carolID, f.waterID, 1).ID

	return f
}

func ptrInt(v int) *int { return &v }

func (a *testApp) tokenFor(user usersqlite.User) string {
	a.t.Helper()
	tok, err := a.tokens.Generate(user.Username, user.ID)
	if err != nil {
		a.t.Fatalf("generate token for %q: %v", user.Username, err)
	}
	return tok
}

// insertCheapUser inserts a direct user (balance as given, xp 0, level 1)
// with a minimum-cost bcrypt hash of "password".
func (a *testApp) insertCheapUser(username string, balance int) usersqlite.User {
	a.t.Helper()
	hashPwd, err := hash.New(bcrypt.MinCost).HashPassword("password")
	if err != nil {
		a.t.Fatalf("hash password: %v", err)
	}
	return a.insertUser(username, hashPwd, balance, 0, 1)
}

// insertUser creates a user through UserRepo.Add so the starting game state is
// provisioned exactly like registration (10 inventory slots, market_slots row
// total 10, mixer slot 1 tier 0). Raw GORM user inserts are deliberately not
// used in fixtures (03 §5.1).
func (a *testApp) insertUser(username, passwordHash string, balance, xp, level int) usersqlite.User {
	a.t.Helper()
	u := userdomain.User{Username: username, Password: passwordHash, Balance: balance, XP: xp, Level: level}
	if err := usersqlite.NewUserRepo(a.db).Add(context.Background(), u); err != nil {
		a.t.Fatalf("provision user %q: %v", username, err)
	}
	var row usersqlite.User
	if err := a.db.DB().Where("username = ?", username).First(&row).Error; err != nil {
		a.t.Fatalf("load provisioned user %q: %v", username, err)
	}
	return row
}

// fixtureMaterialType derives the material type from the canonical fixture
// names: water is liquid, warm_air is gas, everything else is solid.
func fixtureMaterialType(name string) string {
	switch name {
	case "water":
		return gameconfig.MaterialTypeLiquid
	case "warm_air":
		return gameconfig.MaterialTypeGas
	default:
		return gameconfig.MaterialTypeSolid
	}
}

// materialLogoJSON returns the canonical DefaultLogo JSON grid for name, used
// both to store fixture materials and to assert exported material_logo values.
func materialLogoJSON(t *testing.T, name string) string {
	t.Helper()
	raw, err := materialdomain.CanonicalLogoJSON(materialdomain.DefaultLogo(name))
	if err != nil {
		t.Fatalf("canonical logo for %q: %v", name, err)
	}
	return raw
}

// insertMaterial inserts a material with a valid Type, a canonical DefaultLogo
// grid and SoldCount 0 (required by the new NOT NULL/CHECK columns and logo
// decoding on every read).
func (a *testApp) insertMaterial(name string, price int, userID, firstID, secondID *uint, mixTime *int) materialsqlite.Material {
	a.t.Helper()
	m := materialsqlite.Material{
		Name:      name,
		Price:     price,
		Type:      fixtureMaterialType(name),
		Logo:      materialLogoJSON(a.t, name),
		SoldCount: 0,
	}
	if userID != nil {
		v := *userID
		m.UserID = &v
	}
	if firstID != nil {
		v := *firstID
		m.FirstIngredientID = &v
	}
	if secondID != nil {
		v := *secondID
		m.SecondIngredientID = &v
	}
	if mixTime != nil {
		v := *mixTime
		m.MixTime = &v
	}
	if err := a.db.DB().Create(&m).Error; err != nil {
		a.t.Fatalf("insert material %q: %v", name, err)
	}
	return m
}

// insertInventory adds amount units of materialID to the user's inventory
// slots via InventoryRepo.AddToSlots inside a transaction (slot-limited, same
// path as gameplay). It fails loudly if the slots cannot hold the amount.
func (a *testApp) insertInventory(userID, materialID uint, amount int) {
	a.t.Helper()
	repo := inventorysqlite.NewInventoryRepo(a.db)
	err := a.db.WithTx(context.Background(), func(ctx context.Context) error {
		return repo.AddToSlots(ctx, userID, materialID, amount, time.Now())
	})
	if err != nil {
		a.t.Fatalf("add inventory (user %d material %d amount %d): %v", userID, materialID, amount, err)
	}
}

// insertSlot direct-inserts an inventory_slots row (for slot indexes outside
// the provisioned 1..10 rows, or a slot for a fixture with a custom layout).
func (a *testApp) insertSlot(userID uint, slotIndex, capacity int, materialID *uint, amount int) inventorysqlite.InventorySlot {
	a.t.Helper()
	var material *uint
	if materialID != nil {
		v := *materialID
		material = &v
	}
	row := inventorysqlite.InventorySlot{
		UserID:     userID,
		SlotIndex:  slotIndex,
		Capacity:   capacity,
		MaterialID: material,
		Amount:     amount,
		DateTime:   time.Now(),
	}
	if err := a.db.DB().Create(&row).Error; err != nil {
		a.t.Fatalf("insert slot (user %d slot %d): %v", userID, slotIndex, err)
	}
	return row
}

// setSlot overwrites an existing provisioned slot row. materialID 0 empties
// the slot (material_id NULL, amount 0); otherwise material_id/amount are set
// in one UPDATE so the pair CHECK always holds.
func (a *testApp) setSlot(userID uint, slotIndex int, materialID uint, amount int) {
	a.t.Helper()
	updates := map[string]any{"material_id": nil, "amount": 0}
	if materialID != 0 {
		updates = map[string]any{"material_id": materialID, "amount": amount}
	}
	res := a.db.DB().Model(&inventorysqlite.InventorySlot{}).
		Where("user_id = ? AND slot_index = ?", userID, slotIndex).
		Updates(updates)
	if res.Error != nil {
		a.t.Fatalf("set slot (user %d slot %d): %v", userID, slotIndex, res.Error)
	}
	if res.RowsAffected != 1 {
		a.t.Fatalf("set slot (user %d slot %d): %d rows affected, want 1", userID, slotIndex, res.RowsAffected)
	}
}

// setSlotCapacity changes one slot's capacity (10 or 20).
func (a *testApp) setSlotCapacity(userID uint, slotIndex, capacity int) {
	a.t.Helper()
	res := a.db.DB().Model(&inventorysqlite.InventorySlot{}).
		Where("user_id = ? AND slot_index = ?", userID, slotIndex).
		Update("capacity", capacity)
	if res.Error != nil {
		a.t.Fatalf("set slot capacity (user %d slot %d): %v", userID, slotIndex, res.Error)
	}
	if res.RowsAffected != 1 {
		a.t.Fatalf("set slot capacity (user %d slot %d): %d rows affected, want 1", userID, slotIndex, res.RowsAffected)
	}
}

// setMaterialAmount rewrites the stack amount of materialID in the user's
// lowest slot holding it (0 empties that slot). Used to seed small stacks for
// shortfall and race fixtures without touching the legacy inventory table.
func (a *testApp) setMaterialAmount(userID, materialID uint, amount int) {
	a.t.Helper()
	var row inventorysqlite.InventorySlot
	err := a.db.DB().
		Where("user_id = ? AND material_id = ?", userID, materialID).
		Order("slot_index ASC").
		First(&row).Error
	if err != nil {
		a.t.Fatalf("find slot for user %d material %d: %v", userID, materialID, err)
	}
	a.setSlot(userID, row.SlotIndex, materialID, amount)
}

// insertMix inserts a legacy mix row (mixer_id NULL, duration_seconds 0). A
// legacy mix never occupies a mixer and uses the effective-duration fallback
// (named recipe: material mix_time, unnamed: 30s discovery).
func (a *testApp) insertMix(userID, firstID, secondID uint, amount int, when time.Time) mixersqlite.Mix {
	a.t.Helper()
	first, second := firstID, secondID
	m := mixersqlite.Mix{
		UserID:             userID,
		FirstIngredientID:  &first,
		SecondIngredientID: &second,
		Amount:             amount,
		DateTime:           when,
	}
	if err := a.db.DB().Create(&m).Error; err != nil {
		a.t.Fatalf("insert legacy mix (user %d): %v", userID, err)
	}
	return m
}

// insertActiveMix inserts a mix bound to mixerID with a stored duration. The
// (partial unique) index idx_mixes_mixer_active allows only one active mix per
// mixer, so each active mix needs its own idle owned mixer.
func (a *testApp) insertActiveMix(userID, mixerID, firstID, secondID uint, amount int, when time.Time, durationSeconds int) mixersqlite.Mix {
	a.t.Helper()
	first, second, mid := firstID, secondID, mixerID
	m := mixersqlite.Mix{
		UserID:             userID,
		FirstIngredientID:  &first,
		SecondIngredientID: &second,
		Amount:             amount,
		DateTime:           when,
		MixerID:            &mid,
		DurationSeconds:    durationSeconds,
	}
	if err := a.db.DB().Create(&m).Error; err != nil {
		a.t.Fatalf("insert active mix (user %d mixer %d): %v", userID, mixerID, err)
	}
	return m
}

// insertMixer inserts an owned mixer row directly (for extra slots beyond the
// provisioned slot 1, so tests can run several mixes at once).
func (a *testApp) insertMixer(userID uint, slotIndex, tier int) mixersmodsqlite.Mixer {
	a.t.Helper()
	row := mixersmodsqlite.Mixer{
		UserID:    userID,
		SlotIndex: slotIndex,
		Tier:      tier,
		CreatedAt: time.Now(),
	}
	if err := a.db.DB().Create(&row).Error; err != nil {
		a.t.Fatalf("insert mixer (user %d slot %d): %v", userID, slotIndex, err)
	}
	return row
}

// mixerRows returns the user's owned mixers ordered by slot_index ascending.
func (a *testApp) mixerRows(userID uint) []mixersmodsqlite.Mixer {
	a.t.Helper()
	var rows []mixersmodsqlite.Mixer
	if err := a.db.DB().Where("user_id = ?", userID).Order("slot_index ASC").Find(&rows).Error; err != nil {
		a.t.Fatalf("load mixers for user %d: %v", userID, err)
	}
	return rows
}

// inventorySlots returns the user's slot rows ordered by slot_index ascending.
func (a *testApp) inventorySlots(userID uint) []inventorysqlite.InventorySlot {
	a.t.Helper()
	var rows []inventorysqlite.InventorySlot
	if err := a.db.DB().Where("user_id = ?", userID).Order("slot_index ASC").Find(&rows).Error; err != nil {
		a.t.Fatalf("load slots for user %d: %v", userID, err)
	}
	return rows
}

func (a *testApp) insertMarket(userID *uint, materialID uint, amount int) marketsqlite.Market {
	a.t.Helper()
	m := marketsqlite.Market{MaterialID: materialID, Amount: amount, DateTime: time.Now()}
	if userID != nil {
		v := *userID
		m.UserID = &v
	}
	if err := a.db.DB().Create(&m).Error; err != nil {
		a.t.Fatalf("insert market (material %d): %v", materialID, err)
	}
	return m
}

// buyResponseBody is the exact Buy success payload (03 §4.3).
type buyResponseBody struct {
	Message    string `json:"message"`
	MaterialID uint   `json:"material_id"`
	Amount     int    `json:"amount"`
	SoldCount  int    `json:"sold_count"`
	Favorite   bool   `json:"favorite"`
}

// requireBuyResponse asserts the exact Buy success keys and values.
func requireBuyResponse(t *testing.T, raw []byte, materialID uint, amount, soldCount int, favorite bool) {
	t.Helper()
	requireJSONKeys(t, raw, "message", "material_id", "amount", "sold_count", "favorite")
	want := buyResponseBody{
		Message:    "purchase completed successfully",
		MaterialID: materialID,
		Amount:     amount,
		SoldCount:  soldCount,
		Favorite:   favorite,
	}
	if got := decodeBody[buyResponseBody](t, raw); got != want {
		t.Fatalf("buy response = %+v, want %+v; body = %s", got, want, raw)
	}
}

// --- DB state helpers -------------------------------------------------------

func (a *testApp) userRow(id uint) usersqlite.User {
	a.t.Helper()
	var u usersqlite.User
	if err := a.db.DB().First(&u, id).Error; err != nil {
		a.t.Fatalf("load user %d: %v", id, err)
	}
	return u
}

// inventoryAmounts aggregates the user's slot holdings per material (summing
// rows that hold the same material). Empty slots are excluded; a material with
// zero units left has no key.
func (a *testApp) inventoryAmounts(userID uint) map[uint]int {
	a.t.Helper()
	var rows []inventorysqlite.InventorySlot
	if err := a.db.DB().Where("user_id = ? AND material_id IS NOT NULL", userID).Find(&rows).Error; err != nil {
		a.t.Fatalf("load inventory slots for user %d: %v", userID, err)
	}
	out := make(map[uint]int, len(rows))
	for _, row := range rows {
		if row.MaterialID == nil {
			continue
		}
		out[*row.MaterialID] += row.Amount
	}
	return out
}

func (a *testApp) marketRow(id uint) (marketsqlite.Market, bool) {
	a.t.Helper()
	var m marketsqlite.Market
	err := a.db.DB().First(&m, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return marketsqlite.Market{}, false
	}
	if err != nil {
		a.t.Fatalf("load market %d: %v", id, err)
	}
	return m, true
}

func (a *testApp) marketRowCount() int64 {
	a.t.Helper()
	var n int64
	if err := a.db.DB().Model(&marketsqlite.Market{}).Count(&n).Error; err != nil {
		a.t.Fatalf("count market rows: %v", err)
	}
	return n
}

// marketRowFor returns the listing owned by userID for materialID, if any.
func (a *testApp) marketRowFor(userID, materialID uint) (marketsqlite.Market, bool) {
	a.t.Helper()
	var rows []marketsqlite.Market
	if err := a.db.DB().Where("user_id = ? AND material_id = ?", userID, materialID).Find(&rows).Error; err != nil {
		a.t.Fatalf("load market rows for user %d material %d: %v", userID, materialID, err)
	}
	if len(rows) == 0 {
		return marketsqlite.Market{}, false
	}
	return rows[0], true
}

func (a *testApp) mixRow(id uint) (mixersqlite.Mix, bool) {
	a.t.Helper()
	var m mixersqlite.Mix
	err := a.db.DB().First(&m, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return mixersqlite.Mix{}, false
	}
	if err != nil {
		a.t.Fatalf("load mix %d: %v", id, err)
	}
	return m, true
}

func (a *testApp) materialRowByName(name string) (materialsqlite.Material, bool) {
	a.t.Helper()
	var m materialsqlite.Material
	err := a.db.DB().Where("name = ?", name).First(&m).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return materialsqlite.Material{}, false
	}
	if err != nil {
		a.t.Fatalf("load material %q: %v", name, err)
	}
	return m, true
}

func (a *testApp) materialCount() int64 {
	a.t.Helper()
	var n int64
	if err := a.db.DB().Model(&materialsqlite.Material{}).Count(&n).Error; err != nil {
		a.t.Fatalf("count materials: %v", err)
	}
	return n
}

// --- Raw JWT signing for invalid-token cases --------------------------------

func signTestToken(t *testing.T, method jwtlib.SigningMethod, secret string, claims jwtlib.MapClaims) string {
	t.Helper()
	signed, err := jwtlib.NewWithClaims(method, claims).SignedString([]byte(secret))
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return signed
}

func testClaims(userID uint, username string) jwtlib.MapClaims {
	return jwtlib.MapClaims{"username": username, "user_id": userID, "exp": time.Now().Add(time.Hour).Unix()}
}
