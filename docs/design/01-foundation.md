# 01 — Foundation Design (Stage 2, SE-1)

> **Current implementation note:** the backend now uses MySQL (`utils/mysql`, `DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD`/`DB_NAME`, `gorm.io/driver/mysql`), not SQLite. Config §4 below reflects MySQL; task tables and historical notes mentioning the SQLite file or `sqlite.New` describe the original SE-1/SE-2 design history.

Status: design for developer implementation. Companion doc `02-behavior-data.md` (SE-2) owns the
endpoint matrix, SQL constraints and migration details. This doc owns everything cross-cutting:
errors, HTTP boundary, DTO ownership, config, server lifecycle, CORS, JWT/auth, import boundaries,
and the task order.

Binding inputs: PO decisions O1–O12. No new dependencies (`go.mod`/`go.sum` dependency set and
`go 1.25.3` directive unchanged). Public success JSON and success status codes unchanged.

## 0. Decisions at a glance

| Topic | Decision |
|---|---|
| Error model | New `pkg/apperr` (HTTP-free). `pkg/reedam` is **deleted**, not kept as a shim (no dead HTTP logic in `pkg/`). |
| HTTP error writing | Only `internal/gateway/http/respond` knows status codes. `core`/`domain`/`pkg` never import `net/http`. |
| DTOs | Moved to `internal/modules/<module>/core/dto` (package `dto`). Old `adapter/http/dto` dirs deleted. JSON tags frozen. |
| Config | `internal/config`: `Load()` / `LoadFrom(lookup)`; single `Config` struct; no `os.Getenv` anywhere else. |
| Server | Package `httpserver` in `internal/gateway/http`: `NewServer(cfg, verifier, modules) *Server` + `Handler() http.Handler`; `cmd/server` owns `http.Server`, timeouts, signals. |
| CORS | Outermost `http.Handler` wrapper before Gin/auth; exact-origin allowlist; preflight answered with 204 without reaching the router. |
| JWT | One `*jwt.Manager` built in `cmd/server` from `cfg.SecretKey`, injected into `auth` bootstrap and router middleware. HS256 only, `exp` required, 1h TTL. |
| Health endpoint | **None added.** README verifies via register → login → `GET /api/mixer` with Bearer (and 401 without). |

## 1. `pkg/apperr` — application error model

Path: `pkg/apperr/apperr.go` (package `apperr`). Imports allowed: `errors`, `fmt`, `chem-factory/pkg/lang`.
**Must not import `net/http`, Gin, or any module package.**

```go
type Kind int

const (
    KindInternal Kind = iota // zero value: a bare &apperr.Error{} fails safe as 500
    KindBadRequest
    KindUnauthorized
    KindForbidden
    KindNotFound
    KindConflict
)

func (k Kind) String() string // "internal","bad_request","unauthorized","forbidden","not_found","conflict","unknown"

type Error struct {
    Kind    Kind
    Name    string // stable machine-readable name, e.g. lang.ErrorInsufficientBalance
    Message string // human message, may be "" (omitted from JSON, omitempty)
    Cause   error  // underlying error for server-side logs; may be nil
}
func (e *Error) Error() string // Name + ": " + Cause, whichever are non-empty; fallback "internal error"
func (e *Error) Unwrap() error // returns Cause

// Primitive constructor. cause may be nil.
func New(kind Kind, name, message string, cause error) *Error

// Kind-specific constructors. cause is optional (first non-nil wins) so call sites read:
//   apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound, err)
func BadRequest(name, message string, cause ...error) *Error
func Unauthorized(name, message string, cause ...error) *Error
func Forbidden(name, message string, cause ...error) *Error
func NotFound(name, message string, cause ...error) *Error
func Conflict(name, message string, cause ...error) *Error

// Unexpected failure: Name=lang.ErrorUnexpected, Message=lang.MessageUnexpected, Cause=cause.
func Internal(cause error) *Error

// Chain helpers (all nil-safe).
func From(err error) *Error // nil->nil; errors.As for *Error (outermost wins); otherwise Internal(err)
func Is(err error, kind Kind) bool
func KindOf(err error) Kind // nil or non-apperr -> KindInternal
```

Semantics:
- **No logging inside `apperr`.** Core/usecase/domain/repo construct and return; never print.
  Old `reedam.*.WithLog(...)` calls are deleted; the HTTP boundary logs once per 5xx (section 2).
- No mutating builder methods; every constructor returns a fresh `*Error`.
- `From` never loses the cause: a non-`apperr` error is wrapped by `Internal(err)` and becomes a 500.
- **Language constants:** `pkg/lang/lang.go` stays the single table of strings (consts only, no
  imports). Core/domain/repo always pass `lang.Error*` / `lang.Message*` constants, never inline
  literals. Constant names describe the case (`ErrorInsufficientItems` etc.).
- A 4xx error returned from core **must have a non-empty `Name`**; otherwise the responder treats it
  as 500 (fail safe, section 2).
- Retiring `pkg/reedam`: delete `pkg/reedam/` (all 3 files) in F12. `ErrorMessageHTTP` is replaced
  by `respond.Error`; `pkg/reedam/http.reedam.go` is not ported.

Mapping from `reedam` (mechanical, used by F3/F4/F11/F12):

| Old | New |
|---|---|
| `reedam.New().WithError(e).WithErrName(n).WithMessage(m).WithStatus(http.StatusX)` | `apperr.<KindForStatusX>(n, m, e)` |
| `reedam.Unexpected(e)` / `.WithLog(...)` | `apperr.Internal(e)` |
| `reedam.UserNotFound(e)` | `apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound, e)` |
| `reedam.InventoryNotFound(e)` | `apperr.NotFound(lang.ErrorInventoryNotFound, lang.MessageInventoryNotFound, e)` |
| `reedam.MaterialNotFound(e)` | `apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound, e)` |
| `reedam.MarketNotFound(e)` | `apperr.NotFound(lang.ErrorMarketNotFound, lang.MessageMarketNotFound, e)` |
| `reedam.MixNotFound(e)` | `apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound, e)` |
| `reedam.InvalidToken(e)` | `apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken, e)` |
| `reedam.As(err)` | `apperr.From(err)` / `apperr.Is(err, kind)` |
| `reedam.ErrorMessageHTTP(ctx, err)` | `respond.Error(ctx, err)` |

Existing ad-hoc errors become typed errors with these baseline names (SE-2 may only refine the
strings in `lang`, keeping the kind/status fixed by the PO):

| Site | New error |
|---|---|
| self-buy (`market.Buy`) | `apperr.Conflict(lang.ErrorCannotBuyOwnItem, lang.MessageCannotBuyOwnItem)` — 409 |
| not enough market/inventory items (buy, sell, mix) | `apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)` — 409 |
| mix not owned by caller | `apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden)` — 403 |
| invalid material name/price/mix time | `apperr.BadRequest(<existing names/messages>, nil)` — 400 |
| `user.New` empty username/password | `apperr.BadRequest(lang.ErrorInvalidUsername/…, lang.MessageInvalidUsername/…, nil)` |
| `user.GetXP` negative xp | `apperr.Internal(errors.New("xp is negative"))` |

New lang constants required by this doc (add in F2; exact strings):
`ErrorInvalidBody="invalid request body"`, `MessageInvalidBody="request body is missing or malformed"`,
`ErrorInvalidCredentials="invalid credentials"`, `MessageInvalidCredentials="invalid credentials"`,
`ErrorForbidden="forbidden"`, `MessageForbidden="you do not have access to this resource"`,
`ErrorInsufficientItems="insufficient items"`, `MessageInsufficientItems="not enough items"`,
`ErrorCannotBuyOwnItem="cannot buy own item"`, `MessageCannotBuyOwnItem="you cannot buy your own item"`,
`ErrorInsufficientBalance="insufficient balance"`, `MessageInsufficientBalance="insufficient balance"`.
SE-2 adds its remaining names (duplicate material name, already-named mix, etc.) here. Remove
`ErrorWrongPassword`/`MessageWrongPassword` (replaced by uniform `invalid credentials`, O5).

Repository error contract (detailed SQL belongs to SE-2):
- `gorm.ErrRecordNotFound` → `apperr.NotFound(lang.Error<Entity>NotFound, lang.Message<Entity>NotFound, err)`.
- Unique-constraint violation, semantic mapping at repo boundary: duplicate username →
  `apperr.Forbidden(lang.ErrorUserAlreadyExists, lang.MessageUserAlreadyExists, err)` (O4 keeps 403);
  duplicate material name / already-named mix → `apperr.Conflict(<SE-2 lang names>, err)` (O3/O8).
- Conditional `UPDATE ... WHERE amount >= ?` / `DELETE` with `RowsAffected == 0` → `apperr.Conflict(...)`
  or `apperr.NotFound(...)` as SE-2 specifies; never return `nil` on 0 rows when the row must exist.
- Any other DB error → `apperr.Internal(err)`.

## 2. HTTP boundary error responder

Path: `internal/gateway/http/respond/respond.go` (package `respond`). Only this package (plus the
CORS/recovery middleware) maps `apperr.Kind` to HTTP status. It imports `apperr`, `lang`, `gin`,
`log`, `errors`, `net/http`.

```go
type ErrorBody struct {
    Error   string `json:"error"`
    Message string `json:"message,omitempty"`
}

func Error(c *gin.Context, err error)        // general error path
func BindError(c *gin.Context, err error)    // request binding failure path
func StatusFor(kind apperr.Kind) int         // exported for tests
```

| Kind | HTTP status |
|---|---|
| `KindBadRequest` | 400 |
| `KindUnauthorized` | 401 |
| `KindForbidden` | 403 |
| `KindNotFound` | 404 |
| `KindConflict` | 409 |
| `KindInternal`, unknown kind, or 4xx with empty `Name` | 500 |

`Error(c, err)` algorithm:
1. `err == nil` → return without writing (callers must never pass nil; no panic).
2. `ae := apperr.From(err)`.
3. If `ae.Kind == KindInternal` or kind not in the 4xx table or `ae.Name == ""`:
   status 500, body `ErrorBody{Error: lang.ErrorUnexpected, Message: lang.MessageUnexpected}`, and log
   exactly once server-side: `log.Printf("http 500 %s %s: %v", c.Request.Method, c.Request.URL.Path, err)`
   (`%v` walks `Unwrap`, so the full cause chain is logged). Never log headers, query, body, tokens
   or passwords; the client never sees `Name`/`Message`/`Cause` of a 500.
4. Otherwise status from table, body `ErrorBody{Error: ae.Name, Message: ae.Message}`; 4xx errors are
   not logged.
5. Write with `c.AbortWithStatusJSON(status, body)`.

`BindError(c, err)` writes 400 with `ErrorBody{Error: lang.ErrorInvalidBody, Message: lang.MessageInvalidBody}`
via `c.AbortWithStatusJSON`; it does not log and does not echo the raw `json`/validator error text.
Oversize bodies (section 5 body limit) surface here as a bind error → same 400.

Handler rule (all handlers, every method):
```go
var req dto.XRequest
if err := ctx.ShouldBindJSON(&req); err != nil { respond.BindError(ctx, err); return }
resp, err := h.service.X(ctx.Request.Context(), req, userID)
if err != nil { respond.Error(ctx, err); return }
ctx.JSON(http.StatusOK, resp)
```
After `respond.Error`/`respond.BindError` the handler **must `return` immediately** — never fall
through to `ctx.JSON` (this fixes the existing missing `return` in `UserHandler.GetProfile`).
Bind errors use the envelope above (replacing the old `gin.H{"error": err.Error()}`); success JSON and
success statuses (register 201, all others 200) are unchanged. `ErrorMessageHTTP` is gone.
`pkg/dto.ErrorResponse`/`MessageResponse` stay for DTO embedding; `respond.ErrorBody` is the single
error-envelope type.

## 3. DTO relocation map

Request/response structs are owned by the core of each module: `internal/modules/<module>/core/dto`
(package `dto`). DTOs may import only `time` and `chem-factory/pkg/dto`; never `port`, `usecase`,
`domain`, `net/http`, `gin`.

| Moved file (from) | New path | Importers to update (new import path) |
|---|---|---|
| `auth/adapter/http/dto/auth.dto.go` | `auth/core/dto/auth.dto.go` | `auth/core/usecase/auth.usecase.go`, `auth/core/port/market.port.go`, `auth/adapter/http/handler/auth.handler.go` |
| `user/adapter/http/dto/user.dto.go` | `user/core/dto/user.dto.go` | `user/core/usecase/user.usecase.go`, `user/core/port/user.port.go`, `user/adapter/http/handler/user.handler.go` |
| `inventory/adapter/http/dto/inventory.dto.go` | `inventory/core/dto/inventory.dto.go` | `inventory/core/usecase/inventory.usecase.go`, `inventory/core/port/inventory.port.go` |
| `market/adapter/http/dto/market.dto.go` | `market/core/dto/market.dto.go` | `market/core/usecase/market.usecase.go`, `market/core/port/market.port.go`, `market/adapter/http/handler/market.handler.go` |
| `mixer/adapter/http/dto/mixer.dto.go` | `mixer/core/dto/mixer.dto.go` | `mixer/core/usecase/mixer.usecase.go`, `mixer/core/port/mixer.port.go`, `mixer/adapter/http/handler/mixer.handler.go` |

Import path pattern: `chem-factory/internal/modules/<module>/core/dto`. No bootstrap file imports a
DTO package. The five `adapter/http/dto/` directories are deleted. (`auth/core/port/market.port.go`
keeps its existing file name; only its import changes.) `material` has no DTOs.

JSON compatibility rule: moves are **verbatim** — same struct names, field names, field order, every
`json:"..."` tag including `omitempty`, embedded `dto.MessageResponse` (so `message` stays top-level),
and field types. Never normalize nil slices to empty slices (e.g. empty `MixesResponse.Mixes` must
still serialize as `"mixes": null`). New validation must not add/alter JSON tags.

Validation split (consistent rule):
- **Handlers**: binding only — `ShouldBindJSON` (type/shape errors → `respond.BindError`), then call
  the usecase. No business checks in handlers, no binding `validate` tags.
- **Usecases/domain**: all business validation (O6/O7): positive IDs, Mix amount 1..10, Buy/SetForSell
  amount 1..1_000_000, overflow-safe `cost = amount * price`, empty username/password, material
  name/price/mix-time rules. Failures return `apperr.BadRequest` with `lang` names. A missing JSON
  field binds as zero and is rejected by the usecase.

## 4. Config package

Path: `internal/config/config.go` (package `config`). The only place in the repo that reads process
env or `.env` (`godotenv` import lives here and nowhere else).

```go
type Config struct {
    Host               string        // HOST
    Port               int           // PORT
    SecretKey          string        // SECRET_KEY (never logged)
    DBHost             string        // DB_HOST
    DBPort             int           // DB_PORT
    DBUser             string        // DB_USER
    DBPassword         string        // DB_PASSWORD (never logged)
    DBName             string        // DB_NAME
    GinMode            string        // GIN_MODE: "debug" | "test" | "release"
    CORSAllowedOrigins []string      // normalized exact origins; empty = deny all cross-origin
    ShutdownTimeout    time.Duration // SHUTDOWN_TIMEOUT
}

func Load() (Config, error)                                  // loads .env (optional) then LoadFrom(os.LookupEnv)
func LoadFrom(lookup func(string) (string, bool)) (Config, error) // pure; test seam
func (c Config) Addr() string                                // net.JoinHostPort(c.Host, strconv.Itoa(c.Port))
func (c Config) String() string                              // redacted: SecretKey:"<redacted>"
```

`.env` rules: `Load()` calls `godotenv.Load()` (cwd `.env`, never overrides variables already present
in the environment). Missing file (`errors.Is(err, os.ErrNotExist)`) is ignored; any other load error
is returned as `config: load .env: %w`. Values are trimmed; an empty value means "unset" (default
applies) except `SECRET_KEY`, where empty is an error. `LoadFrom` never touches `.env` or the process
environment: tests build configs with a map lookup (e.g. `func(k string)(string,bool){v,ok:=m[k];return v,ok}`).
`Load` must not log anything. `LoadFrom` collects **all** violations with `errors.Join` (fixed check
order below) and returns `Config{}` with the joined error. `Config.String()` never includes `SecretKey`.

| Env var | Default | Validation (error text; never includes the value, except non-secret gotchas) |
|---|---|---|
| `SECRET_KEY` | none (required) | `config: SECRET_KEY is required`; trimmed length ≥ 32 bytes → `config: SECRET_KEY must be at least 32 characters`; placeholder check: lowercased value equals one of `secretkey`, `secret`, `changeme`, `change-me`, `change_me`, `your-secret-key`, `your_secret_key`, `placeholder`, or contains `changeme`, `placeholder`, `replace-with`, `example`, `secretkey` → `config: SECRET_KEY must not be a placeholder value` |
| `PORT` | `8090` | base-10 integer, 1..65535 → `config: PORT must be an integer between 1 and 65535 (got %q)` |
| `HOST` | `127.0.0.1` | non-empty, no whitespace (`strings.IndexFunc(unicode.IsSpace) < 0`) → `config: HOST must not be empty or contain whitespace` |
| `DB_HOST` | `127.0.0.1` | non-empty, no whitespace → `config: DB_HOST must not be empty or contain whitespace` |
| `DB_PORT` | `3306` | base-10 integer, 1..65535 → `config: DB_PORT must be an integer between 1 and 65535 (got %q)` |
| `DB_USER` | `chem_factory` | non-empty, no whitespace → `config: DB_USER must not be empty or contain whitespace` |
| `DB_PASSWORD` | `chem_factory` | empty/unset falls back to the default `chem_factory` (no validation error; redacted in `Config.String()`) |
| `DB_NAME` | `chem_factory` | non-empty, no whitespace → `config: DB_NAME must not be empty or contain whitespace` |
| `GIN_MODE` | `release` | one of `debug`, `test`, `release` → `config: GIN_MODE must be one of debug, test, release (got %q)` |
| `CORS_ALLOWED_ORIGINS` | empty | comma-split, trim, drop empty, dedupe. Each entry parsed with `url.Parse`: scheme `http`/`https`, non-empty host, no userinfo (`u.User == nil`), no path (`u.Path == "" && u.RawPath == ""`), no query/fragment/opaque, no `*`, not `null`; stored as `strings.ToLower(scheme) + "://" + strings.ToLower(host)` with default port (`:80` for http, `:443` for https) stripped → `config: CORS_ALLOWED_ORIGINS entry %q must be an exact origin like http://localhost:3000` |
| `SHUTDOWN_TIMEOUT` | `10s` | `time.ParseDuration`, must be > 0 → `config: SHUTDOWN_TIMEOUT must be a positive duration (got %q)` |

Config is loaded once per process in `cmd/server`, `cmd/migration`, `cmd/seed` and passed explicitly
(no `os.Getenv` in modules/bootstrap/gateway; `auth/bootstrap` loses its `os.Getenv`). All three
binaries call `config.Load()` and fail fast, so `migrate`/`seed` also require a valid `SECRET_KEY`.

`.env.example` (full replacement; the placeholder is rejected by design):

```dotenv
# Server listen address
HOST=127.0.0.1
PORT=8090
# debug | test | release
GIN_MODE=release
# Required. At least 32 characters, not a placeholder.
# Generate one with: openssl rand -hex 32
SECRET_KEY=replace-with-openssl-rand-hex-32
# MySQL database connection (docker compose mysql service defaults)
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=chem_factory
DB_PASSWORD=chem_factory
DB_NAME=chem_factory
# Comma-separated exact origins allowed for cross-origin browser requests.
# Empty = deny all cross-origin requests.
# Example: CORS_ALLOWED_ORIGINS=http://localhost:5173,https://app.example.com
CORS_ALLOWED_ORIGINS=
# Graceful shutdown budget
SHUTDOWN_TIMEOUT=10s
```

The user's local `.env` is **not** edited; note for the PO/QA: the current local `.env`
(`SECRET_KEY = SecretKey`) will now fail startup by design until the user sets a 32+ char key.

## 5. Server lifecycle, router seams, CORS, verification

`internal/gateway/http/server.go` is rewritten with **package `httpserver`** (avoids colliding with
`net/http`; import as `httpserver "chem-factory/internal/gateway/http"`).

```go
type Modules struct {
    User      userBootstrap.Module
    Auth      authBootstrap.Module
    Inventory inventoryBootstrap.Module
    Market    marketBootstrap.Module
    Mixer     mixerBootstrap.Module
}

type Server struct { handler http.Handler }

func NewServer(cfg config.Config, verifier jwt.Verifier, modules Modules) *Server
func (s *Server) Handler() http.Handler // returns the full chain (CORS → Gin engine)
```

`NewServer` never calls `log.Fatal`, never runs a listener, never reads env. It calls
`gin.SetMode(cfg.GinMode)` before `gin.New()`, builds the engine and wraps it with CORS.

Middleware chain, outermost → innermost:
1. `middleware.CORS(cfg.CORSAllowedOrigins)` — plain `func(http.Handler) http.Handler`, wraps the
   engine directly so preflight never reaches Gin, the router or JWT auth.
2. `gin.Logger()`.
3. Recovery: `gin.CustomRecovery` that passes
   `apperr.New(apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected, fmt.Errorf("panic: %v\n%s", recovered, debug.Stack()))`
   to `respond.Error` (so the panic and stack are logged once and the client gets the generic 500 envelope).
4. `middleware.BodyLimit(1 << 20)` (1 MiB): if `c.Request.Body != nil`, wrap with
   `http.MaxBytesReader(c.Writer, c.Request.Body, max)`; oversize bodies fail in `ShouldBindJSON` → 400
   `invalid request body` (O12 accepted, cheap, no 413 contract).
5. Routes — paths/methods exactly as today (no health endpoint, no renames):

| Group | Auth | Routes |
|---|---|---|
| `/api/auth` | none | `POST /register` (201), `POST /login` (200) |
| `/api/user` | `middleware.Auth(verifier)` | `GET /profile` |
| `/api/inventory` | Auth | `GET /export` |
| `/api/market` | Auth | `GET /export`, `POST /buy`, `POST /set-for-sell` |
| `/api/mixer` | Auth | `POST ""`, `POST /check`, `GET ""`, `PATCH /new`, `PATCH ""` |

CORS (`internal/gateway/http/middleware/cors.go`), `func CORS(allowedOrigins []string) func(http.Handler) http.Handler`:
- Build a `map[string]struct{}` from the already-normalized allowlist once per call. Empty list = map empty.
- Per request: `origin := r.Header.Get("Origin")`. If `origin == ""` → pass through untouched.
- If `Origin` is present, **always** add `Vary: Origin` (dedupe if already present) on the response,
  allowed or not, preflight or actual.
- Preflight = `r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != ""`.
  Look up `strings.ToLower(origin)` in the set.
  - Allowed: set `Access-Control-Allow-Origin: <raw request Origin>`, `Access-Control-Allow-Methods: GET, POST, PATCH, OPTIONS`, `Access-Control-Allow-Headers: Authorization, Content-Type`.
  - Disallowed: set none of the `Access-Control-*` headers.
  - In both cases write `204` with empty body and return (never calls next).
- Actual request: if allowed set `Access-Control-Allow-Origin: <raw request Origin>`; otherwise only
  `Vary: Origin`. Then call next. Status and body (including errors) are untouched.
- Never emit `Access-Control-Allow-Origin: *`, never reflect an unlisted origin, never set
  `Access-Control-Allow-Credentials` (no credentials mode), no exposed-headers header, no
  `Access-Control-Max-Age`.

`cmd/server/main.go` (W1): `main()` calls `run() error` and `log.Fatal`s on error. `run()`:
`cfg, err := config.Load()` → `db, err := mysql.New(mysql.Config{Host: cfg.DBHost, Port: cfg.DBPort, User: cfg.DBUser, Password: cfg.DBPassword, Name: cfg.DBName})` → `tokens, err := jwt.NewManager(cfg.SecretKey)`
→ build the five modules (`authBootstrap.NewModule(db, tokens)`, others `NewModule(db)`) → `srv := httpserver.NewServer(cfg, tokens, modules)` →
```go
httpSrv := &http.Server{
    Addr: cfg.Addr(), Handler: srv.Handler(),
    ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
    WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 1 << 20,
}
```
Graceful shutdown: `ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)`;
run `httpSrv.ListenAndServe()` in a goroutine sending to a buffered `errCh`. On `ctx.Done()`: create
`context.WithTimeout(context.Background(), cfg.ShutdownTimeout)`, call `httpSrv.Shutdown(shCtx)`; on
shutdown error call `httpSrv.Close()` and return the error. On serve error other than
`http.ErrServerClosed`, return it (process exits non-zero). Close the DB after shutdown if
`Database.Close()` exists (SE-2).

Health/verification story for README (no new endpoint; the existing auth flow exercises router DB +
JWT end to end): start server → register (`POST /api/auth/register`, 201) → login (`POST /api/auth/login`,
copy `token`) → `curl -s http://localhost:8090/api/mixer -H "Authorization: Bearer $TOKEN"` → 200
`{"mixes":null}`; `curl -i http://localhost:8090/api/mixer` without the header → 401 `missing token`.
README must also get: the 7-row config table, `openssl rand -hex 32` instruction, updated project
structure (no `pkg/reedam`, no MySQL/Docker; add `internal/config`, `pkg/apperr`,
`internal/gateway/http/respond`, `core/dto`), and note the working directory must be the repo root.

## 6. Auth contract

**Authorization header grammar (O1):** exactly `Authorization: Bearer <token>`.
- Header absent or value `""` → 401 `{ "error": "missing token", "message": "authorization token is required" }`.
- `len(r.Header.Values("Authorization")) > 1` → invalid. Otherwise take the single value.
- Split at the first space (0x20): `scheme` must equal `"Bearer"` case-insensitively
  (`strings.EqualFold`); `token` must be non-empty and contain no space, tab, CR or LF. So
  `"Bearer"`, `"Bearer "`, `"Bearer  tok"`, `"Bearer tok extra"`, `"Basic ..."`, raw JWT without
  scheme, tabs as separators → all invalid. No token from query, cookie or other headers.
- Invalid → 401 `{ "error": "invalid token", "message": "invalid or expired token" }`.

**Parser location:** unexported `parseBearer(header string) (token string, ok bool)` in
`internal/gateway/http/middleware/auth.go` (HTTP wire grammar lives at the gateway, unit-tested in
the same package). `pkg/jwt` only accepts/returns raw token strings.

**Middleware** (`middleware/auth.go`, replaces `middleware/user.middleware.go`, package `middleware`; the
old local `JWTManager` interface is deleted in favour of `jwt.Verifier`):
```go
func Auth(verifier jwt.Verifier) gin.HandlerFunc // verifier is the *jwt.Manager from cmd/server
```
Flow: read header → missing → `respond.Error(c, apperr.Unauthorized(lang.ErrorMissingToken, lang.MessageMissingToken)); return`
→ parse → failure → `respond.Error(c, apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken, err)); return`
→ `username, userID, err := verifier.Verify(token)` → if `err != nil || userID == 0 || username == ""`
→ same 401 `invalid token` → else `c.Set("user_id", userID)` (uint), `c.Set("username", username)`,
`c.Next()`. `respond.Error` aborts. Context keys `user_id` / `username` are unchanged; handlers keep
`ctx.GetUint("user_id")`.

**`pkg/jwt`** (rewritten, HTTP-free; imports `apperr`, `lang`, `golang-jwt/jwt/v4`, `encoding/json`,
`errors`, `strconv`, `time`):
```go
const TokenTTL = time.Hour
type Generator interface { Generate(username string, userID uint) (string, error) }
type Verifier  interface { Verify(token string) (string, uint, error) }

type Manager struct { secret []byte }
func NewManager(secret string) (*Manager, error) // error if len(secret) < 32
func (m *Manager) Generate(username string, userID uint) (string, error)
func (m *Manager) Verify(token string) (string, uint, error)
```
- `Generate`: `jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{"username": username, "user_id": userID, "exp": time.Now().Add(TokenTTL).Unix()})`, signed with `m.secret`. Signing failure → `apperr.Internal(err)`.
- `Verify`: `jwt.ParseWithClaims(token, jwt.MapClaims{}, keyFunc, jwt.WithValidMethods([]string{"HS256"}), jwt.WithJSONNumber())`.
  `keyFunc` additionally requires `token.Method.Alg() == jwt.SigningMethodHS256.Alg()` and returns
  `m.secret` (`[]byte`). **Important:** golang-jwt v4.5.2 has no `WithExpirationRequired`, so after a
  successful parse explicitly require `exp`: claim must exist as `json.Number`, parse as int64, and
  `claims.VerifyExpiresAt(time.Now().Unix(), true)` must be true. Also require `user_id` as
  `json.Number` parsed with `strconv.ParseUint(s, 10, strconv.IntSize)` with result > 0 (rejects
  floats, negatives, overflow, 0), and `username` as a non-empty `string`. `nbf`/`iat` are not
  required; no leeway. Any failure returns
  `("", 0, apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken, cause))`.
- Tests sign tokens directly with the same secret to cover expired, missing-`exp`, HS512, `none`,
  wrong-secret, non-numeric/zero `user_id`, missing/empty `username`.

**Wiring (one manager, zero `os.Getenv` in modules):**
- `cmd/server` builds `tokens, _ := jwt.NewManager(cfg.SecretKey)` once, passes the same pointer to
  `authBootstrap.NewModule(db, tokens)` and to `httpserver.NewServer(cfg, tokens, modules)`.
- `internal/modules/auth/bootstrap/auth.module.go`: `func NewModule(db *database.Database, tokens jwt.Generator) Module`;
  delete the `os` import and `jwt.NewJWT(os.Getenv("SECRET_KEY"))`; pass `tokens` to
  `handler.NewAuthHandler(authUsecase, tokens)`.
- `auth/adapter/http/handler/auth.handler.go` holds `jwt.Generator` (from `pkg/jwt`), **not**
  `middleware.JWTManager`; drop the `internal/gateway/http/middleware` import (removes the
  adapter→gateway dependency).
- `cmd/migration` and `cmd/seed` call `config.Load()` (for `DB_*` + validation) but never build a
  JWT manager.
- `pkg/hash`: `CheckPassword` returns a sentinel `hash.ErrPasswordMismatch` on mismatch (no HTTP
  knowledge, no lang); `HashPassword` failure returns `apperr.Internal(err)`. `auth` usecase maps
  `ErrPasswordMismatch` and user-not-found to `apperr.Unauthorized(lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials[, cause])` (O5).

## 7. Import-boundary enforcement

Rules: `internal/modules/*/core/**` and `internal/modules/*/domain/**` must not import `net/http`
(or `net/http/*`), `github.com/gin-gonic/gin`, `internal/gateway/...`, any module's `adapter/...`,
`pkg/reedam`, `utils/mysql`. `pkg/**` must not import `net/http` or Gin. `net/http` is allowed only in
`internal/gateway/**` and `cmd/**`. Env access (`os.Getenv`, `os.LookupEnv`, `godotenv`) only in
`internal/config`.

Verification commands (run from repo root; all must print nothing / `OK`):

```bash
# 1. core/** and domain/** forbidden imports
go list -f '{{.ImportPath}}{{range .Imports}} {{.}}{{end}}' ./internal/modules/... \
  | awk '$1 ~ /\/core\// || $1 ~ /\/domain$/ { for (i=2;i<=NF;i++) if ($i ~ /^(net\/http|github.com\/gin-gonic\/gin|chem-factory\/internal\/gateway|chem-factory\/internal\/modules\/[^ ]*\/adapter|chem-factory\/pkg\/reedam|chem-factory\/utils\/mysql)/) print "FORBIDDEN", $1, "->", $i }'

# 2. pkg/** must be HTTP-free
go list -f '{{.ImportPath}}{{range .Imports}} {{.}}{{end}}' ./pkg/... \
  | awk '{ for (i=2;i<=NF;i++) if ($i ~ /^(net\/http|github.com\/gin-gonic\/gin)/) print "FORBIDDEN", $1, "->", $i }'

# 3. env access only in internal/config
grep -rnE 'os\.(Getenv|LookupEnv)|godotenv' --include='*.go' cmd internal pkg utils | grep -v '^internal/config/' || true

# 4. no leftovers
grep -rn 'pkg/reedam\|utils/mysql' --include='*.go' . || true
```

## 8. Implementation order: F1–F12, W1–W3

Small tasks, disjoint files. Parallel groups are marked; a task may start once its dependencies are
done. The full tree compiles only after F12 and W1–W3 land (half-migrated `reedam` references and the
`sqlite.New` signature change break `go build ./...` in between), so each task verifies with
`go test`/`go build` on the packages it touches; the
combined `go build ./... && go vet ./... && go test ./...` + section 7 commands is the Stage-2 gate.

| ID | Task / files | Depends | Definition of done |
|---|---|---|---|
| **F1** | `pkg/apperr/apperr.go` + `apperr_test.go` | — | Exact API of section 1; table tests for `From`/`Is`/`Unwrap`/`Error()`; `go list -deps ./pkg/apperr` has no `net/http`. |
| **F2** | `pkg/lang/lang.go` additions from section 1 | — | Constants added, wrong-password constants removed; compiles. |
| **F3** | `pkg/hash/hash.go` | F1,F2 | No `reedam`/`net/http`; mismatch returns `ErrPasswordMismatch`; hash failure `apperr.Internal`; tests for match/mismatch. |
| **F4** | `pkg/jwt/jwt.go` (+ `jwt_test.go`) | F1,F2 | `Manager`/`NewManager`/`Generator`/`Verifier` per section 6; tests cover HS256 success, expired, missing `exp`, HS512, `none`, wrong secret, bad `user_id`/`username`; `go list -deps ./pkg/jwt` has no `net/http`. |
| **F5** | `internal/config/config.go` (+ `config_test.go`) | — | Struct, `Load`/`LoadFrom`/`Addr`/`String`; defaults + each validation error + placeholder rejection + CORS normalization + `Load` ignores missing `.env`; tests use `LoadFrom` only. |
| **F6** | `.env.example`; `README.md` (config table, verify flow, project structure) | F5 (text only) | Matches section 4/5; the shipped placeholder is rejected (unit-verified in F5 by using the same literal). |
| **F7** | `internal/gateway/http/respond/respond.go` + `respond_test.go` | F1,F2 | Table test for every Kind → status, envelope, 500 generic body + single log line, 4xx empty-Name → 500, `BindError` body; `respond.Error(nil)` no-op. |
| **F8** | `internal/gateway/http/middleware/auth.go` (+ test); delete `middleware/user.middleware.go` | F4,F7 | `parseBearer` table tests (section 6 cases); middleware tests with stub `jwt.Verifier` for missing/malformed/verify-fail/success + context values. |
| **F9** | `internal/gateway/http/middleware/cors.go`, `bodylimit.go` (+ cors test) | — | Algorithm of section 5: preflight 204 allowed/disallowed/empty, actual request, `Vary: Origin` always when Origin present, no `*`, no credentials header, non-preflight OPTIONS passes through; body limit truncates oversize body. |
| **F10** | DTO relocation (section 3): add 5 `core/dto` packages, delete 5 `adapter/http/dto` dirs, update imports in 5 usecases, 5 ports, 4 handlers | — | `grep -rn 'adapter/http/dto' --include='*.go' .` is empty; structs/tags identical (`git diff -M` shows pure moves + import lines). |
| **F11** | Handler + repository `reedam` migration: 5 handlers (`respond.Error`/`BindError`, add missing `return` in `UserHandler.GetProfile`), 5 sqlite repos (`apperr` mapping per section 1; no SQL/semantics changes) | F7,F10,F1,F2 | No `reedam` in `adapter/`; handlers use the section 2 pattern; `go build ./internal/modules/...` passes for these packages. |
| **F12** | Usecase/domain `reedam` migration (auth/user/market/mixer usecases, `user/domain/user.domain.go`, any remaining call sites under `internal/` and `pkg/`) + delete `pkg/reedam/`, `utils/mysql/`, `docker-compose.yml` | F3,F4,F11 | No `reedam` under `internal/` or `pkg/` (except the deleted dir); `cmd/seed` is converted in W3, so repo-wide `grep -rn 'reedam' --include='*.go' .` is empty only after W3; section 7 command 1 clean for usecases/domain. Behavior changes (range checks, 403/409 names, auth 401) are applied by SE-2 tasks on top. |
| **W1** | (a) `utils/sqlite/sqlite.go`: `New(path string) (*Database, error)` (minimal; SE-2 adds pragmas) + `auth/bootstrap/auth.module.go` injection; (b) `internal/gateway/http/server.go` rewrite + `cmd/server/main.go` + root `main.go` runner (`go run ./cmd/server`, `./cmd/migration`, `./cmd/seed`) | (a) after F4; (b) after F4,F7,F8,F9,F10,F11,F12 | `NewServer`/`Handler` per section 5; `cmd/server` has timeouts + graceful shutdown, builds the single JWT manager; no `os.Getenv` outside `internal/config`; `go build ./...` passes (only after W2/W3 — see pitfall); httptest smoke: `GET /api/mixer` → 401, preflight allowed origin → 204 with headers, full register/login/mixer flow → 200. |
| **W2** | `cmd/migration/main.go` | W1(a) | Uses `config.Load()`, `sqlite.New(cfg.DBPath)`; returns errors instead of `panic`; runs against a **copy** of `sqlite.db` only (never the original). |
| **W3** | `cmd/seed/main.go` | W1(a) | Uses `config.Load()`, `sqlite.New(cfg.DBPath)`; `reedam.As(err)` → `apperr.Is(err, apperr.KindNotFound)`; no `os.Getenv`. |

Parallelisation: group A = F1, F2, F5, F9, F10 (disjoint files). Group B (after A) = F3, F4, F6, F7.
Group C = F8; then F11; then F12. W1 after F12; W2 and W3 in parallel after W1(a).
`go.mod`, `go.sum`, `.env`, `sqlite.db`, `graphify-out/` are never touched; do not run `go mod tidy`.

Pitfalls to watch:
- **Import cycles:** `core/dto` must not import `port`/`usecase`; `respond` imports no module
  package; `pkg/apperr`, `pkg/jwt`, `pkg/lang`, `pkg/hash` import nothing from `internal/` except
  `pkg` neighbors. `auth/handler` must drop its `gateway/http/middleware` import (use `jwt.Generator`).
- `auth.module.go` creating its own JWT or reading `os.Getenv` breaks the single-manager rule.
- `main.go` single-file `go run ./cmd/server/main.go` compiles only that file — switch to package
  paths so extra files in `cmd/server` are included; `main.go` execs `go run`, so cwd is the repo root
  (`.env`, `sqlite.db` paths depend on it).
- `gin.SetMode` is global: set it before `gin.New()` and only from `cfg.GinMode` (tests use `test`).
- `sqlite.New` now takes a path and returns an error: no `panic` in `cmd/*`; fail fast with
  `log.Fatal` in `main`. W1(a) breaks `cmd/migration` and `cmd/seed` (they still call `sqlite.New()`)
  until W2/W3 land — land W1(a)+W2+W3 as one merge unit, or let W1(a) also apply the mechanical
  two call-site edits. Likewise `cmd/seed`'s `reedam.As` is the last `reedam` reference after F12.
- `w.WriteHeader` ordering in CORS: set all headers and `Vary` before writing 204; for actual
  requests set headers before calling `next`.

## 9. Contracts SE-2 must obey (and open items)

- Only `apperr.Kind` decides HTTP status; name/message strings come from `pkg/lang`; core never
  imports `net/http`; handlers never construct error bodies.
- All business validation and ownership/balance/state checks live in usecases (section 3 split);
  outcomes per O2–O8 (403 non-owned, 409 insufficient balance/items/duplicates/self-buy, 401 uniform
  `invalid credentials`, 400 range violations). New names/messages get new `lang` constants.
- Repositories translate `gorm.ErrRecordNotFound` → NotFound and the semantic unique-constraint /
  zero-`RowsAffected` cases → Forbidden (username) or Conflict (materials/mixes/inventory/market);
  no swallowed errors (`_ = err`) in usecases. Transactions return the `apperr` unchanged.
- Services keep the relocated DTO types and frozen JSON tags; success statuses unchanged.
- `auth` login: unknown user and wrong password both yield
  `apperr.Unauthorized(lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials, cause)`;
  register duplicate username is `Forbidden` (`ErrorUserAlreadyExists`) from both pre-check and repo.
- DB layer: `mysql.New(mysql.Config{...})` with connection pool + `WithTx`, indexes/constraints and migration
  are SE-2's; foundation fixes only the constructor signature and call sites. (Historical SE-1 design used `sqlite.New(path)`; current code uses MySQL.)
- Open for PO/QA: the existing local `.env` fails startup until the user sets a real `SECRET_KEY`.
  500 responses use the generic JSON envelope; unknown routes keep Gin's default 404/405 plain-text
  responses (no route-level JSON 404 was requested).
