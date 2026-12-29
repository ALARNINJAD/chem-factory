// Package mysql opens and manages the process-wide MySQL database connection
// used by Chem-Factory.
package mysql

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"os"
	"strconv"
	"time"

	drivermysql "github.com/go-sql-driver/mysql"
	gormmysql "gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// Config holds the MySQL connection settings. It is intentionally independent
// of internal/config so this package can be used by cmd/*, migration and
// tests without import cycles.
type Config struct {
	Host     string
	Port     int
	User     string
	Password string
	Name     string
}

// Database wraps the GORM handle for one MySQL database.
//
// GORM uses a normal connection pool (bounded open/idle connections with
// lifetime and idle timeouts), so concurrent requests can run in parallel.
type Database struct {
	db *gorm.DB
}

// newGORMLogger builds the GORM logger used for the process database.
//
// The logger is configured to emit only slow-query warnings and real SQL
// errors (LogLevel Warn) so operational problems stay visible, while:
//   - ParameterizedQueries keeps bind placeholders ("?") in logged SQL instead
//     of interpolating bound values, so password hashes, passwords, usernames
//     and other row values (including newline-bearing input) can never reach
//     the logs.
//   - IgnoreRecordNotFoundError suppresses the expected "record not found"
//     trace produced by lookups such as login and seeding.
//   - Colorful is disabled so logs stay plain text when stdout is redirected.
func newGORMLogger(writer io.Writer) gormlogger.Interface {
	return gormlogger.New(log.New(writer, "\r\n", log.LstdFlags), gormlogger.Config{
		SlowThreshold:             time.Second,
		LogLevel:                  gormlogger.Warn,
		IgnoreRecordNotFoundError: true,
		ParameterizedQueries:      true,
		Colorful:                  false,
	})
}

// dsn builds the MySQL DSN with escape-safe credential handling via the
// driver's Config.FormatDSN. UTF-8 (utf8mb4) and UTC timestamps are enforced.
func dsn(cfg Config) string {
	c := drivermysql.NewConfig()
	c.User = cfg.User
	c.Passwd = cfg.Password
	c.Net = "tcp"
	c.Addr = net.JoinHostPort(cfg.Host, strconv.Itoa(cfg.Port))
	c.DBName = cfg.Name
	c.ParseTime = true
	c.ClientFoundRows = true
	c.Loc = time.UTC
	c.Collation = "utf8mb4_unicode_ci"
	c.Params = map[string]string{"charset": "utf8mb4"}
	return c.FormatDSN()
}

// addr returns the non-secret host:port/database label used in error messages.
func addr(cfg Config) string {
	return cfg.Host + ":" + strconv.Itoa(cfg.Port) + "/" + cfg.Name
}

// validate checks the connection settings without echoing the password.
func validate(cfg Config) error {
	if cfg.Host == "" {
		return errors.New("host must not be empty")
	}
	if cfg.Port < 1 || cfg.Port > 65535 {
		return fmt.Errorf("port must be between 1 and 65535 (got %d)", cfg.Port)
	}
	if cfg.User == "" {
		return errors.New("user must not be empty")
	}
	if cfg.Name == "" {
		return errors.New("database name must not be empty")
	}
	return nil
}

// New opens the MySQL database described by cfg and verifies it is reachable
// with a ping. The connection pool allows up to 25 open and 5 idle
// connections, with 5 minute connection lifetime and idle timeouts. On any
// failure New closes any partially opened connection and returns an error
// wrapped as `mysql: open "<host>:<port>/<name>": <cause>`. New never panics,
// never logs credentials, and does not log on success.
func New(cfg Config) (*Database, error) {
	if err := validate(cfg); err != nil {
		return nil, fmt.Errorf("mysql: invalid config: %w", err)
	}
	label := addr(cfg)

	gdb, err := gorm.Open(gormmysql.Open(dsn(cfg)), &gorm.Config{
		TranslateError: true,
		Logger:         newGORMLogger(os.Stdout),
	})
	if err != nil {
		// gorm.Open may return a handle alongside the error; close it so a
		// failed open never leaks a connection.
		if gdb != nil {
			if sqlDB, dbErr := gdb.DB(); dbErr == nil {
				_ = sqlDB.Close()
			}
		}
		return nil, fmt.Errorf("mysql: open %q: %w", label, err)
	}

	sqlDB, err := gdb.DB()
	if err != nil {
		return nil, fmt.Errorf("mysql: open %q: %w", label, err)
	}
	sqlDB.SetMaxOpenConns(25)
	sqlDB.SetMaxIdleConns(5)
	sqlDB.SetConnMaxLifetime(5 * time.Minute)
	sqlDB.SetConnMaxIdleTime(5 * time.Minute)
	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("mysql: open %q: %w", label, err)
	}
	return &Database{db: gdb}, nil
}

// DB returns the underlying GORM handle.
//
// DB() bypasses any ambient transaction. Use Extract(ctx) inside a WithTx
// callback so queries join the active transaction.
func (d *Database) DB() *gorm.DB {
	return d.db
}

// txKey is the context key under which WithTx stores the active transaction.
type txKey struct{}

// Extract returns the GORM handle bound to ctx: the active transaction when
// ctx was produced by WithTx, otherwise a session on the pool bound to ctx.
// Repository code should always query through Extract so it transparently
// joins an ambient transaction.
func (d *Database) Extract(ctx context.Context) *gorm.DB {
	if tx, ok := ctx.Value(txKey{}).(*gorm.DB); ok {
		return tx
	}
	return d.db.WithContext(ctx)
}

// WithTx runs fn inside a GORM transaction. Queries inside fn must use
// Extract(ctx) to join the transaction; calling DB() performs work outside it.
//
// If fn returns an error the transaction rolls back and that error is returned
// unchanged (so application error values survive rollback). InnoDB deadlocks
// (MySQL error 1213) are retried up to 4 more times (5 attempts in total,
// including the first) with a short backoff; the callback runs again from the
// start on each retry.
func (d *Database) WithTx(ctx context.Context, fn func(ctx context.Context) error) error {
	const maxAttempts = 5
	var lastErr error
	for attempt := 1; attempt <= maxAttempts; attempt++ {
		lastErr = d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			return fn(context.WithValue(ctx, txKey{}, tx))
		})
		if lastErr == nil || !isDeadlock(lastErr) || attempt == maxAttempts {
			return lastErr
		}
		select {
		case <-ctx.Done():
			return lastErr
		case <-time.After(time.Duration(attempt) * 10 * time.Millisecond):
		}
	}
	return lastErr
}

// isDeadlock reports whether err is a MySQL InnoDB deadlock error.
func isDeadlock(err error) bool {
	var mysqlErr *drivermysql.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == 1213
}

// IsTx reports whether ctx carries an active transaction created by WithTx.
func IsTx(ctx context.Context) bool {
	_, ok := ctx.Value(txKey{}).(*gorm.DB)
	return ok
}

// Close closes the underlying *sql.DB connection pool.
func (d *Database) Close() error {
	sqlDB, err := d.db.DB()
	if err != nil {
		return fmt.Errorf("mysql: close: %w", err)
	}
	if err := sqlDB.Close(); err != nil {
		return fmt.Errorf("mysql: close: %w", err)
	}
	return nil
}
