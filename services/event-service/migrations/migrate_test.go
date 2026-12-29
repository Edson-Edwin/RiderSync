package migrations

import (
	"context"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	postgres "github.com/testcontainers/testcontainers-go/modules/postgres"
	"io/fs"
	"testing"
	"time"
)

func TestFreshSchemaMigrationAndRestart(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	container, err := postgres.Run(ctx, "postgis/postgis:15-3.3", postgres.WithDatabase("render_test"),
		postgres.WithUsername("test"), postgres.WithPassword("test"), postgres.BasicWaitStrategies())
	if err != nil {
		t.Fatal(err)
	}
	defer testcontainers.TerminateContainer(container)
	uri, err := container.ConnectionString(ctx, "sslmode=disable")
	if err != nil {
		t.Fatal(err)
	}
	config, err := pgxpool.ParseConfig(uri)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.RuntimeParams["search_path"] = "events_schema,public"
	pool, err := pgxpool.NewWithConfig(ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	// Managed providers can fail unqualified extension declarations with an
	// app schema first, even after an "already exists" skip notice.
	// Reject the legacy unqualified declarations to exercise that failure.
	if _, err := pool.Exec(ctx, `
		CREATE FUNCTION public.require_explicit_extension_schema() RETURNS event_trigger
		LANGUAGE plpgsql AS $$
		BEGIN
			IF current_query() ~ 'CREATE EXTENSION IF NOT EXISTS (postgis|pg_trgm|"uuid-ossp");' THEN
				RAISE EXCEPTION 'extension schema must be explicit';
			END IF;
		END;
		$$;
		CREATE EVENT TRIGGER require_explicit_extension_schema
		ON ddl_command_end WHEN TAG IN ('CREATE EXTENSION')
		EXECUTE FUNCTION public.require_explicit_extension_schema();
	`); err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := Apply(ctx, pool, "events_schema"); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM event_schema_migrations`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	expected, err := fs.Glob(files, "*.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	if count != len(expected) {
		t.Fatalf("migration count=%d", count)
	}
	if _, err := pool.Exec(ctx, `SELECT is_paid,ticket_price,venue_changed_at FROM events; SELECT qr_code_hash FROM event_tickets; SELECT * FROM event_bookmarks`); err != nil {
		t.Fatal(err)
	}
	t.Run("publication retries", func(t *testing.T) { checkPublicationRetries(t, pool) })
	t.Run("event details", func(t *testing.T) { checkEventDetails(t, pool) })
	t.Run("event schedules", func(t *testing.T) { checkEventSchedule(t, pool) })
	t.Run("event visibility", func(t *testing.T) { checkEventVisibility(t, pool) })
	t.Run("event capacity", func(t *testing.T) { checkEventCapacity(t, pool) })
	t.Run("relocate published event", func(t *testing.T) { checkVenueEdit(t, pool) })
	if _, err := pool.Exec(ctx, `UPDATE event_schema_migrations SET checksum='edited' WHERE name='003_add_ticketing.up.sql'`); err != nil {
		t.Fatal(err)
	}
	if err := Apply(ctx, pool, "events_schema"); err == nil {
		t.Fatal("modified migration should be rejected")
	}
}
