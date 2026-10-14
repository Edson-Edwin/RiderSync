package migrations

import (
	"context"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/testcontainers/testcontainers-go"
	postgres "github.com/testcontainers/testcontainers-go/modules/postgres"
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
	for i := 0; i < 2; i++ {
		if err := Apply(ctx, pool, "events_schema"); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM event_schema_migrations`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 3 {
		t.Fatalf("migration count=%d", count)
	}
	if _, err := pool.Exec(ctx, `SELECT is_paid,ticket_price FROM events; SELECT qr_code_hash FROM event_tickets; SELECT * FROM event_bookmarks`); err != nil {
		t.Fatal(err)
	}
	if _, err := pool.Exec(ctx, `UPDATE event_schema_migrations SET checksum='edited' WHERE name='003_add_ticketing.up.sql'`); err != nil {
		t.Fatal(err)
	}
	if err := Apply(ctx, pool, "events_schema"); err == nil {
		t.Fatal("modified migration should be rejected")
	}
}
