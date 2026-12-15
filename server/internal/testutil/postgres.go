package testutil

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
	"syscall"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/suma/suma/server/internal/config"
	"github.com/suma/suma/server/internal/database"
	"gorm.io/gorm"
)

// DSN creates a private PostgreSQL schema. No database means a failed gate.
func DSN(t *testing.T) string {
	t.Helper()
	values, err := config.ReadEnvironment()
	if err != nil {
		t.Fatal(err)
	}
	base := values.Get("SUMA_TEST_DATABASE_DSN", "")
	if base == "" {
		t.Fatal("SUMA_TEST_DATABASE_DSN is required; set it in .env.local or the test environment")
	}
	admin, err := sql.Open("pgx", base)
	if err != nil {
		t.Fatal("open PostgreSQL test connection failed")
	}
	raw := make([]byte, 12)
	if _, err := rand.Read(raw); err != nil {
		t.Fatal(err)
	}
	schema := "suma_test_" + hex.EncodeToString(raw)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if _, err = admin.ExecContext(ctx, `CREATE SCHEMA "`+schema+`"`); err != nil {
		_ = admin.Close()
		var databaseError *pgconn.PgError
		if errors.As(err, &databaseError) {
			t.Fatalf("create isolated PostgreSQL test schema failed (SQLSTATE %s); check test database credentials and CREATE permission", databaseError.Code)
		}
		if errors.Is(err, syscall.ECONNREFUSED) {
			t.Fatal("create isolated PostgreSQL test schema failed (connection refused); check that PostgreSQL is running and SUMA_TEST_DATABASE_DSN host/port are reachable")
		}
		if errors.Is(err, context.DeadlineExceeded) {
			t.Fatal("create isolated PostgreSQL test schema failed (deadline exceeded); check PostgreSQL reachability")
		}
		var netError net.Error
		if errors.As(err, &netError) {
			t.Fatal("create isolated PostgreSQL test schema failed (network error); check SUMA_TEST_DATABASE_DSN address and TLS settings")
		}
		t.Fatal("create isolated PostgreSQL test schema failed; check SUMA_TEST_DATABASE_DSN syntax, TLS and credentials")
	}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if _, err := admin.ExecContext(ctx, `DROP SCHEMA "`+schema+`" CASCADE`); err != nil {
			var databaseError *pgconn.PgError
			if errors.As(err, &databaseError) {
				t.Errorf("clean up PostgreSQL test schema failed (SQLSTATE %s)", databaseError.Code)
			} else if errors.Is(err, context.DeadlineExceeded) {
				t.Error("clean up PostgreSQL test schema failed (deadline exceeded)")
			} else {
				t.Error("clean up PostgreSQL test schema failed")
			}
		}
		_ = admin.Close()
	})
	if strings.HasPrefix(base, "postgres://") || strings.HasPrefix(base, "postgresql://") {
		u, err := url.Parse(base)
		if err != nil {
			t.Fatal("invalid PostgreSQL test URL")
		}
		q := u.Query()
		q.Set("search_path", schema)
		u.RawQuery = q.Encode()
		return u.String()
	}
	return fmt.Sprintf("%s search_path=%s", base, schema)
}
func Open(t *testing.T) (*gorm.DB, error) {
	t.Helper()
	db, err := database.Open(DSN(t))
	if err == nil {
		t.Cleanup(func() {
			pool, _ := db.DB()
			if pool != nil {
				_ = pool.Close()
			}
		})
	}
	return db, err
}
