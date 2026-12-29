// Package sqlite opens and manages the process-wide SQLite database
// connection used by Chem-Factory.
package sqlite

import (
	"context"
	"fmt"
	"io"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"time"

	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"
)

// Database wraps the GORM handle for a single SQLite file.
//
// The underlying *sql.DB is configured with a pool of exactly one connection
// (MaxOpenConns=1, MaxIdleConns=1). Every caller in the process therefore
// queues on that single connection, and transactions acquire a reserved write
// lock up front (via _txlock=immediate) so deferred read-to-write upgrades
// cannot fail with SQLITE_BUSY.
//
// Deadlock warning: while inside WithTx, the transaction holds the only
// connection in the pool. Code running inside the callback must use
// Extract(ctx) for every query; calling DB() (or opening a second connection)
// inside WithTx blocks forever waiting for the connection the transaction
// already owns.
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

// New opens the SQLite database at path and verifies it is reachable.
//
// The file is opened with WAL journaling, a 5000 ms busy timeout, foreign key
// enforcement, and immediate transaction locking. The connection pool is
// limited to a single connection so in-process callers serialize cleanly.
// On any failure New closes any partially opened connection and returns an
// error wrapped as `sqlite: open "<path>": <cause>`. New never panics and does
// not log on success.
//
// Inside WithTx always use Extract(ctx); never call DB(), because the pool of
// one connection would deadlock.
func New(path string) (*Database, error) {
	q := url.Values{}
	q.Set("_journal_mode", "WAL")
	q.Set("_busy_timeout", "5000")
	q.Set("_foreign_keys", "on")
	q.Set("_txlock", "immediate")
	// Build the DSN by hand: (&url.URL{Scheme: "file", Path: path}).String()
	// produces "file://..." for relative paths, which go-sqlite3 rejects with
	// "invalid uri authority".
	dsn := "file:" + (&url.URL{Path: filepath.ToSlash(path)}).EscapedPath() + "?" + q.Encode()

	gdb, err := gorm.Open(sqlite.Open(dsn), &gorm.Config{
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
		return nil, fmt.Errorf("sqlite: open %q: %w", path, err)
	}

	sqlDB, err := gdb.DB()
	if err != nil {
		return nil, fmt.Errorf("sqlite: open %q: %w", path, err)
	}
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)
	sqlDB.SetConnMaxLifetime(0)
	if err := sqlDB.Ping(); err != nil {
		_ = sqlDB.Close()
		return nil, fmt.Errorf("sqlite: open %q: %w", path, err)
	}
	return &Database{db: gdb}, nil
}

// DB returns the underlying GORM handle.
//
// Do not call DB() inside a WithTx callback: the transaction already owns the
// pool's only connection and the call will deadlock. Use Extract(ctx) inside
// transactions.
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

// WithTx runs fn inside a transaction. The transaction begins with BEGIN
// IMMEDIATE (see the _txlock DSN parameter) and holds the pool's single
// connection until fn returns.
//
// Use Extract(ctx) for all queries inside fn; never call DB(). If fn returns
// an error the transaction rolls back and that error is returned unchanged
// (so application error values survive rollback).
func (d *Database) WithTx(ctx context.Context, fn func(ctx context.Context) error) error {
	return d.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return fn(context.WithValue(ctx, txKey{}, tx))
	})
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
		return fmt.Errorf("sqlite: close: %w", err)
	}
	if err := sqlDB.Close(); err != nil {
		return fmt.Errorf("sqlite: close: %w", err)
	}
	return nil
}
