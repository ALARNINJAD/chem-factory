// Package mysqltest creates isolated MySQL databases for tests.
//
// Each call creates a uniquely named database on the MySQL server described by
// TEST_DB_HOST (default 127.0.0.1), TEST_DB_PORT (default 3306),
// TEST_DB_USER (default root) and TEST_DB_PASSWORD (default root), opens the
// application mysql.Database against it and registers a cleanup that closes the
// pool and drops the database. No test is skipped: if MySQL is unavailable the
// test fails with a clear message.
package mysqltest

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"fmt"
	"net"
	"os"
	"strconv"
	"sync/atomic"
	"testing"
	"time"

	drivermysql "github.com/go-sql-driver/mysql"

	"chem-factory/utils/mysql"
)

var counter atomic.Uint64

func envOr(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func uniqueDBName() string {
	var buf [6]byte
	if _, err := rand.Read(buf[:]); err != nil {
		return fmt.Sprintf("cf_test_%d_%d_%d", time.Now().UnixNano(), os.Getpid(), counter.Add(1))
	}
	return fmt.Sprintf("cf_test_%s_%d_%d", hex.EncodeToString(buf[:]), os.Getpid(), counter.Add(1))
}

// New creates a uniquely named MySQL database and returns an open Database
// pointing at it. The database is dropped and its connection pool closed when
// the test ends. It fails the test immediately if the MySQL server is not
// reachable or the database cannot be created.
func New(t *testing.T) *mysql.Database {
	t.Helper()

	host := envOr("TEST_DB_HOST", "127.0.0.1")
	portStr := envOr("TEST_DB_PORT", "3306")
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1 || port > 65535 {
		t.Fatalf("mysqltest: TEST_DB_PORT must be an integer between 1 and 65535 (got %q)", portStr)
	}
	user := envOr("TEST_DB_USER", "root")
	password := envOr("TEST_DB_PASSWORD", "root")

	adminCfg := drivermysql.NewConfig()
	adminCfg.User = user
	adminCfg.Passwd = password
	adminCfg.Net = "tcp"
	adminCfg.Addr = net.JoinHostPort(host, portStr)
	adminCfg.Timeout = 5 * time.Second
	adminCfg.ParseTime = true
	adminCfg.Loc = time.UTC

	admin, err := sql.Open("mysql", adminCfg.FormatDSN())
	if err != nil {
		t.Fatalf("mysqltest: open MySQL admin connection at %s: %v", adminCfg.Addr, err)
	}
	if err := admin.Ping(); err != nil {
		_ = admin.Close()
		t.Fatalf("mysqltest: MySQL server unavailable at %s as %q: %v (set TEST_DB_HOST, TEST_DB_PORT, TEST_DB_USER, TEST_DB_PASSWORD)", adminCfg.Addr, user, err)
	}

	name := uniqueDBName()
	if _, err := admin.Exec("CREATE DATABASE `" + name + "` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"); err != nil {
		_ = admin.Close()
		t.Fatalf("mysqltest: create database %s: %v", name, err)
	}

	db, err := mysql.New(mysql.Config{
		Host:     host,
		Port:     port,
		User:     user,
		Password: password,
		Name:     name,
	})
	if err != nil {
		_, _ = admin.Exec("DROP DATABASE IF EXISTS `" + name + "`")
		_ = admin.Close()
		t.Fatalf("mysqltest: open test database %s: %v", name, err)
	}

	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("mysqltest: close test database %s: %v", name, err)
		}
		if _, err := admin.Exec("DROP DATABASE IF EXISTS `" + name + "`"); err != nil {
			t.Errorf("mysqltest: drop test database %s: %v", name, err)
		}
		if err := admin.Close(); err != nil {
			t.Errorf("mysqltest: close admin connection: %v", err)
		}
	})

	return db
}

// TableDDL returns the SHOW CREATE TABLE statement for table.
func TableDDL(t testing.TB, db *mysql.Database, table string) string {
	t.Helper()
	var name, ddl string
	if err := db.DB().Raw("SHOW CREATE TABLE `"+table+"`").Row().Scan(&name, &ddl); err != nil {
		t.Fatalf("mysqltest: SHOW CREATE TABLE %s: %v", table, err)
	}
	return ddl
}

// TableExists reports whether table exists in the current test database.
func TableExists(t testing.TB, db *mysql.Database, table string) bool {
	t.Helper()
	var count int64
	if err := db.DB().Raw(
		"SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?",
		table,
	).Scan(&count).Error; err != nil {
		t.Fatalf("mysqltest: table lookup %s: %v", table, err)
	}
	return count > 0
}

// ListTables returns all table names in the current test database, sorted.
func ListTables(t testing.TB, db *mysql.Database) []string {
	t.Helper()
	var names []string
	if err := db.DB().Raw(
		"SELECT table_name FROM information_schema.tables WHERE table_schema = DATABASE() ORDER BY table_name",
	).Scan(&names).Error; err != nil {
		t.Fatalf("mysqltest: list tables: %v", err)
	}
	return names
}

// TableColumns returns the columns of table in definition order.
func TableColumns(t testing.TB, db *mysql.Database, table string) []string {
	t.Helper()
	var names []string
	if err := db.DB().Raw(
		"SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ordinal_position",
		table,
	).Scan(&names).Error; err != nil {
		t.Fatalf("mysqltest: columns of %s: %v", table, err)
	}
	return names
}

// IndexColumn describes one column of an index in priority order.
type IndexColumn struct {
	Name      string `gorm:"column:index_name"`
	NonUnique int    `gorm:"column:non_unique"`
	Seq       int    `gorm:"column:seq_in_index"`
	Column    string `gorm:"column:column_name"`
}

// IndexColumns returns the columns of index on table in SEQ_IN_INDEX order.
// It returns nil when the index does not exist.
func IndexColumns(t testing.TB, db *mysql.Database, table, index string) []IndexColumn {
	t.Helper()
	var rows []IndexColumn
	if err := db.DB().Raw(
		"SELECT index_name, non_unique, seq_in_index, column_name FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? AND index_name = ? ORDER BY seq_in_index",
		table, index,
	).Scan(&rows).Error; err != nil {
		t.Fatalf("mysqltest: index %s on %s: %v", index, table, err)
	}
	return rows
}

// ListIndexes returns the distinct index names on table, sorted.
func ListIndexes(t testing.TB, db *mysql.Database, table string) []string {
	t.Helper()
	var names []string
	if err := db.DB().Raw(
		"SELECT DISTINCT index_name FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = ? ORDER BY index_name",
		table,
	).Scan(&names).Error; err != nil {
		t.Fatalf("mysqltest: list indexes on %s: %v", table, err)
	}
	return names
}
