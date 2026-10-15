package migrations

import (
	"context"
	"crypto/sha256"
	"embed"
	"fmt"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed *.up.sql
var files embed.FS

const legacyExtensionPrelude = `CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`

// Apply initializes a fresh schema and records each migration atomically.
// A session lock serializes concurrent deployments; a checksum catches edits.
func Apply(ctx context.Context, pool *pgxpool.Pool, schema string) error {
	conn, err := pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err = conn.Exec(ctx, `SELECT pg_advisory_lock(736291, hashtext($1))`, schema); err != nil {
		return err
	}
	defer conn.Exec(context.Background(), `SELECT pg_advisory_unlock(736291, hashtext($1))`, schema)
	if _, err = conn.Exec(ctx, "CREATE SCHEMA IF NOT EXISTS "+pgx.Identifier{schema}.Sanitize()); err != nil {
		return err
	}
	if _, err = conn.Exec(ctx, `CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public;
        CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA public;
        CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA public;`); err != nil {
		return fmt.Errorf("install required event extensions: %w", err)
	}
	if _, err = conn.Exec(ctx, `CREATE TABLE IF NOT EXISTS event_schema_migrations (
        name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`); err != nil {
		return err
	}
	entries, err := files.ReadDir(".")
	if err != nil {
		return err
	}
	var names []string
	for _, entry := range entries {
		if strings.HasSuffix(entry.Name(), ".up.sql") {
			names = append(names, entry.Name())
		}
	}
	sort.Strings(names)
	for _, name := range names {
		body, err := files.ReadFile(name)
		if err != nil {
			return err
		}
		checksum := fmt.Sprintf("%x", sha256.Sum256(body))
		var previous string
		err = conn.QueryRow(ctx, `SELECT checksum FROM event_schema_migrations WHERE name=$1`, name).Scan(&previous)
		if err == nil {
			if previous != checksum {
				return fmt.Errorf("migration %s checksum changed", name)
			}
			continue
		}
		if err != pgx.ErrNoRows {
			return err
		}
		tx, err := conn.Begin(ctx)
		if err != nil {
			return err
		}
		// Legacy SQL 003 includes its own BEGIN/COMMIT. The runner owns the
		// transaction so schema changes and the history record commit together.
		sql := strings.TrimSpace(string(body))
		if name == "001_initial_schema.up.sql" {
			// Extensions were already provisioned explicitly in public above.
			// On Aiven, repeating unqualified CREATE EXTENSION with the app
			// schema first can fail to resolve public.spatial_ref_sys.
			// Keep the embedded file/checksum unchanged for existing deployments.
			sql = strings.TrimSpace(strings.TrimPrefix(sql, legacyExtensionPrelude))
		}
		sql = strings.TrimSpace(strings.TrimPrefix(sql, "BEGIN;"))
		sql = strings.TrimSpace(strings.TrimSuffix(sql, "COMMIT;"))
		if _, err = tx.Exec(ctx, sql); err == nil {
			_, err = tx.Exec(ctx, `INSERT INTO event_schema_migrations(name,checksum) VALUES($1,$2)`, name, checksum)
		}
		if err != nil {
			tx.Rollback(context.Background())
			return fmt.Errorf("apply migration %s (use a fresh schema or baseline existing migrations): %w", name, err)
		}
		if err = tx.Commit(ctx); err != nil {
			return err
		}
	}
	return nil
}
