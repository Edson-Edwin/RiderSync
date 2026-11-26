package kafka

import (
	"context"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"github.com/testcontainers/testcontainers-go"
	"github.com/testcontainers/testcontainers-go/modules/postgres"
	"github.com/testcontainers/testcontainers-go/wait"
)

func setupTestDB(t *testing.T) (*pgxpool.Pool, func()) {
	t.Helper()
	ctx := context.Background()
	if address := os.Getenv("EVENT_OPS_TEST_DATABASE_URL"); address != "" {
		admin, err := pgxpool.New(ctx, address)
		require.NoError(t, err)
		t.Cleanup(admin.Close)
		schema := pgx.Identifier{"relay_" + uuid.NewString()[:8]}.Sanitize()
		_, err = admin.Exec(ctx, "CREATE SCHEMA "+schema)
		require.NoError(t, err)
		t.Cleanup(func() { _, err := admin.Exec(ctx, "DROP SCHEMA "+schema+" CASCADE"); require.NoError(t, err) })
		config, err := pgxpool.ParseConfig(address)
		require.NoError(t, err)
		config.ConnConfig.RuntimeParams["search_path"] = schema + ",public"
		pool, err := pgxpool.NewWithConfig(ctx, config)
		require.NoError(t, err)
		return pool, pool.Close
	}

	postgresContainer, err := postgres.RunContainer(ctx,
		testcontainers.WithImage("postgres:15-alpine"),
		postgres.WithDatabase("testdb"),
		postgres.WithUsername("testuser"),
		postgres.WithPassword("testpassword"),
		testcontainers.WithWaitStrategy(
			wait.ForLog("database system is ready to accept connections").
				WithOccurrence(2).
				WithStartupTimeout(45*time.Second),
		),
	)
	if err != nil {
		if !testing.Short() {
			t.Fatalf("required PostgreSQL fixture: %v", err)
		}
		t.Skipf("failed to start postgres container: %s", err)
		return nil, func() {}
	}

	connStr, err := postgresContainer.ConnectionString(ctx, "sslmode=disable")
	require.NoError(t, err)

	pool, err := pgxpool.New(ctx, connStr)
	require.NoError(t, err)

	cleanup := func() {
		pool.Close()
		postgresContainer.Terminate(ctx)
	}

	return pool, cleanup
}

func TestNewOutboxPublisher(t *testing.T) {
	pool, cleanup := setupTestDB(t)
	if pool == nil {
		return
	}
	defer cleanup()

	// Should create successfully even if broker is not reachable immediately (librdkafka connects async)
	publisher, err := NewOutboxPublisher(pool, "localhost:9092")
	assert.NoError(t, err)
	assert.NotNil(t, publisher)
	assert.Equal(t, "events.integration", publisher.topic)

	// We can't fully test Start() without a real Kafka cluster and schema setup,
	// but we can ensure NewOutboxPublisher works as expected.
}
