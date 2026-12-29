package sqlite

import (
	"bytes"
	"context"
	"errors"
	"io"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	sqlitedriver "gorm.io/driver/sqlite"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// loggerRecord is a tiny local model used to exercise the GORM logger against
// a real temp SQLite database. It mirrors the users table shape closely enough
// to verify that sensitive columns never reach the log output.
type loggerRecord struct {
	ID       uint   `gorm:"primaryKey;autoIncrement"`
	Username string `gorm:"not null;unique"`
	Password string `gorm:"not null"`
}

func (loggerRecord) TableName() string { return "logger_test_records" }

// gormLoggerConfig extracts the embedded logger.Config from the concrete
// logger returned by gorm.io/gorm/logger.New. GORM does not expose the config
// through its Interface; reflection keeps the assertion deterministic and
// avoids capturing the global stdout.
func gormLoggerConfig(t *testing.T, l gormlogger.Interface) gormlogger.Config {
	t.Helper()
	v := reflect.ValueOf(l)
	if v.Kind() != reflect.Ptr || v.IsNil() {
		t.Fatalf("logger is %T, want non-nil pointer", l)
	}
	field := v.Elem().FieldByName("Config")
	if !field.IsValid() || !field.CanInterface() {
		t.Fatalf("logger %T does not expose Config", l)
	}
	cfg, ok := field.Interface().(gormlogger.Config)
	if !ok {
		t.Fatalf("logger Config has type %T, want gormlogger.Config", field.Interface())
	}
	return cfg
}

func TestNewGORMLoggerConfig(t *testing.T) {
	cfg := gormLoggerConfig(t, newGORMLogger(io.Discard))

	if cfg.LogLevel != gormlogger.Warn {
		t.Errorf("LogLevel = %v, want Warn", cfg.LogLevel)
	}
	if !cfg.ParameterizedQueries {
		t.Error("ParameterizedQueries = false, want true")
	}
	if !cfg.IgnoreRecordNotFoundError {
		t.Error("IgnoreRecordNotFoundError = false, want true")
	}
	if cfg.SlowThreshold != time.Second {
		t.Errorf("SlowThreshold = %v, want 1s", cfg.SlowThreshold)
	}
	if cfg.Colorful {
		t.Error("Colorful = true, want false")
	}
}

func TestNewGORMLoggerParamsFilter(t *testing.T) {
	l := newGORMLogger(io.Discard)
	filter, ok := l.(gorm.ParamsFilter)
	if !ok {
		t.Fatalf("logger %T does not implement gorm.ParamsFilter", l)
	}

	const query = "SELECT id, password FROM users WHERE username = ?"
	sql, params := filter.ParamsFilter(context.Background(), query, "ghost\nFAKE LOG LINE")
	if sql != query {
		t.Errorf("ParamsFilter sql = %q, want %q", sql, query)
	}
	if len(params) != 0 {
		t.Errorf("ParamsFilter returned params %v, want none", params)
	}
}

func TestNewGORMLoggerTrace(t *testing.T) {
	secret := "UniquePassw0rd!123"
	secretHash := "$2a$10$DUPLICATESECRETBCRYPTHASHVALUE012345678901234567890"

	t.Run("record not found is ignored", func(t *testing.T) {
		var buf bytes.Buffer
		l := newGORMLogger(&buf)
		called := false
		for _, err := range []error{gorm.ErrRecordNotFound, gormlogger.ErrRecordNotFound} {
			l.Trace(context.Background(), time.Now(), func() (string, int64) {
				called = true
				return "SELECT * FROM users WHERE username = ?", 0
			}, err)
		}
		if called {
			t.Error("Trace invoked the SQL callback for ErrRecordNotFound")
		}
		if buf.Len() != 0 {
			t.Errorf("log output for record not found = %q, want empty", buf.String())
		}
	})

	t.Run("normal error is logged with placeholders and without values", func(t *testing.T) {
		var buf bytes.Buffer
		l := newGORMLogger(&buf)
		l.Trace(context.Background(), time.Now(), func() (string, int64) {
			return "INSERT INTO users (username,password) VALUES (?,?)", 0
		}, errors.New("UNIQUE constraint failed: users.username"))

		out := buf.String()
		if !strings.Contains(out, "UNIQUE constraint failed: users.username") {
			t.Errorf("error log missing error message: %q", out)
		}
		if !strings.Contains(out, "INSERT INTO users (username,password) VALUES (?,?)") {
			t.Errorf("error log missing parameterized SQL: %q", out)
		}
		for _, leaked := range []string{secret, secretHash, "$2a$", "$2b$"} {
			if strings.Contains(out, leaked) {
				t.Errorf("error log leaked %q: %q", leaked, out)
			}
		}
	})

	t.Run("successful non-slow query is silent at Warn level", func(t *testing.T) {
		var buf bytes.Buffer
		l := newGORMLogger(&buf)
		l.Trace(context.Background(), time.Now(), func() (string, int64) {
			return "SELECT * FROM users WHERE username = ?", 1
		}, nil)
		if buf.Len() != 0 {
			t.Errorf("successful query log output = %q, want empty", buf.String())
		}
	})

	t.Run("slow query is logged with placeholders and without values", func(t *testing.T) {
		var buf bytes.Buffer
		l := newGORMLogger(&buf)
		l.Trace(context.Background(), time.Now().Add(-2*time.Second), func() (string, int64) {
			return "SELECT * FROM users WHERE username = ? AND password = ?", 1
		}, nil)

		out := buf.String()
		if !strings.Contains(out, "SLOW SQL >= 1s") {
			t.Errorf("slow query log missing SLOW SQL marker: %q", out)
		}
		if !strings.Contains(out, "SELECT * FROM users WHERE username = ? AND password = ?") {
			t.Errorf("slow query log missing parameterized SQL: %q", out)
		}
		for _, leaked := range []string{secret, secretHash, "$2a$", "$2b$"} {
			if strings.Contains(out, leaked) {
				t.Errorf("slow query log leaked %q: %q", leaked, out)
			}
		}
	})
}

func TestNewGORMLoggerIntegration(t *testing.T) {
	const (
		password     = "UniquePassw0rd!123"
		passwordHash = "$2a$10$DUPLICATESECRETBCRYPTHASHVALUE012345678901234567890"
		newlineUser  = "ghost\nFAKE LOG LINE"
	)

	var buf bytes.Buffer
	path := filepath.Join(t.TempDir(), "logger.db")
	gdb, err := gorm.Open(sqlitedriver.Open(path), &gorm.Config{
		TranslateError: true,
		Logger:         newGORMLogger(&buf),
	})
	if err != nil {
		t.Fatalf("gorm.Open error: %v", err)
	}
	sqlDB, err := gdb.DB()
	if err != nil {
		t.Fatalf("gdb.DB() error: %v", err)
	}
	t.Cleanup(func() {
		if err := sqlDB.Close(); err != nil {
			t.Errorf("close test db: %v", err)
		}
	})

	if err := gdb.AutoMigrate(&loggerRecord{}); err != nil {
		t.Fatalf("AutoMigrate error: %v", err)
	}

	if err := gdb.Create(&loggerRecord{Username: "alice", Password: passwordHash}).Error; err != nil {
		t.Fatalf("seed Create error: %v", err)
	}
	if buf.Len() != 0 {
		t.Errorf("successful Create logged output = %q, want empty", buf.String())
	}

	// Duplicate registration must log the error, but only placeholders, never
	// the attempted bcrypt hash or password.
	buf.Reset()
	dupErr := gdb.Create(&loggerRecord{Username: "alice", Password: "$2a$10$ATTEMPTEDBCRYPTVALUE"}).Error
	if !errors.Is(dupErr, gorm.ErrDuplicatedKey) {
		t.Fatalf("duplicate Create error = %v, want gorm.ErrDuplicatedKey", dupErr)
	}
	dupLog := buf.String()
	if dupLog == "" {
		t.Fatal("duplicate Create produced no log output, want error log")
	}
	if !strings.Contains(dupLog, dupErr.Error()) || !strings.Contains(dupLog, "INSERT INTO") {
		t.Errorf("duplicate Create log missing error/INSERT: %q", dupLog)
	}
	if !strings.Contains(dupLog, "?") {
		t.Errorf("duplicate Create log missing placeholders: %q", dupLog)
	}
	for _, leaked := range []string{"ATTEMPTEDBCRYPTVALUE", passwordHash, password, "$2a$", "$2b$"} {
		if strings.Contains(dupLog, leaked) {
			t.Errorf("duplicate Create log leaked %q: %q", leaked, dupLog)
		}
	}

	// A missing row must not emit GORM's "record not found" noise.
	buf.Reset()
	if err := gdb.Where("username = ?", "nobody").First(&loggerRecord{}).Error; !errors.Is(err, gorm.ErrRecordNotFound) {
		t.Fatalf("missing row error = %v, want gorm.ErrRecordNotFound", err)
	}
	if buf.Len() != 0 {
		t.Errorf("record-not-found query logged output = %q, want empty", buf.String())
	}

	// Erroring SELECT with a newline-bearing value must be logged with a
	// placeholder, so the payload can never inject a raw log line.
	buf.Reset()
	if err := gdb.Where("ghost_column = ?", newlineUser).First(&loggerRecord{}).Error; err == nil {
		t.Fatal("SELECT on missing column error = nil, want SQL error")
	}
	selectLog := buf.String()
	if selectLog == "" {
		t.Fatal("erroring SELECT produced no log output, want error log")
	}
	if !strings.Contains(selectLog, "ghost_column = ?") {
		t.Errorf("erroring SELECT log missing placeholder: %q", selectLog)
	}
	for _, line := range strings.Split(selectLog, "\n") {
		if strings.TrimSpace(line) == "FAKE LOG LINE" {
			t.Errorf("erroring SELECT log contained injected raw line: %q", selectLog)
		}
	}
	for _, leaked := range []string{"FAKE LOG LINE", newlineUser, password, passwordHash} {
		if strings.Contains(selectLog, leaked) {
			t.Errorf("erroring SELECT log leaked %q: %q", leaked, selectLog)
		}
	}
}

func TestNewConfiguresParameterizedLogger(t *testing.T) {
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := New(path)
	if err != nil {
		t.Fatalf("New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("Close() error: %v", err)
		}
	})

	l := db.DB().Logger
	cfg := gormLoggerConfig(t, l)
	if cfg.LogLevel != gormlogger.Warn {
		t.Errorf("New logger LogLevel = %v, want Warn", cfg.LogLevel)
	}
	if !cfg.ParameterizedQueries {
		t.Error("New logger ParameterizedQueries = false, want true")
	}
	if !cfg.IgnoreRecordNotFoundError {
		t.Error("New logger IgnoreRecordNotFoundError = false, want true")
	}
	if cfg.SlowThreshold != time.Second {
		t.Errorf("New logger SlowThreshold = %v, want 1s", cfg.SlowThreshold)
	}
	if cfg.Colorful {
		t.Error("New logger Colorful = true, want false")
	}

	filter, ok := l.(gorm.ParamsFilter)
	if !ok {
		t.Fatalf("New logger %T does not implement gorm.ParamsFilter", l)
	}
	if _, params := filter.ParamsFilter(context.Background(), "SELECT * FROM users WHERE username = ?", "secret"); len(params) != 0 {
		t.Errorf("New logger ParamsFilter returned params %v, want none", params)
	}
}
