package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"slices"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/ridersync/platform"
	"github.com/segmentio/kafka-go"
)

func databaseConfig(render bool) (*pgxpool.Config, error) {
	dsn := os.Getenv("DATABASE_URL")
	jdbc := dsn == ""
	if jdbc {
		if render && strings.TrimSpace(os.Getenv("SPRING_DATASOURCE_URL")) == "" {
			return nil, errors.New("Render requires DATABASE_URL or SPRING_DATASOURCE_URL")
		}
		dsn = strings.TrimPrefix(platform.Env("SPRING_DATASOURCE_URL", "jdbc:postgresql://localhost:5433/rental_db"), "jdbc:")
	}
	cfg, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		return nil, errors.New("invalid rental database URL")
	}
	if jdbc {
		cfg.ConnConfig.User = platform.Env("SPRING_DATASOURCE_USERNAME", platform.Env("PGUSER", "roadsync"))
		if password, ok := os.LookupEnv("SPRING_DATASOURCE_PASSWORD"); ok {
			cfg.ConnConfig.Password = password
		}
	}
	cfg.ConnConfig.RuntimeParams["timezone"] = "UTC"
	cfg.ConnConfig.ConnectTimeout = 5 * time.Second
	cfg.MaxConns = 5
	if render {
		cfg.MaxConns = 3
	}
	cfg.MaxConnIdleTime = 5 * time.Minute
	cfg.MaxConnLifetime = 20 * time.Minute
	return cfg, nil
}

func kafkaTransport(render bool) (*kafka.Transport, error) {
	// Keep the Render profile's TLS default. The local smoke fixture
	// explicitly selects PLAINTEXT for the isolated test broker.
	if render && strings.TrimSpace(os.Getenv("KAFKA_SECURITY_PROTOCOL")) == "" {
		if err := os.Setenv("KAFKA_SECURITY_PROTOCOL", "SASL_SSL"); err != nil {
			return nil, err
		}
	}
	return platform.Transport()
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, os.Interrupt)
	defer stop()
	render := slices.Contains(strings.Split(os.Getenv("SPRING_PROFILES_ACTIVE"), ","), "render")
	if render || platform.Hosted() {
		origins := os.Getenv("CORS_ORIGINS")
		if strings.Trim(origins, ", \t") == "" || strings.Contains(origins, "*") {
			log.Fatal("CORS_ORIGINS requires explicit origins")
		}
	}
	secret := os.Getenv("JWT_SECRET")
	if len(secret) < 32 || strings.TrimSpace(secret) == "" {
		log.Fatal("JWT_SECRET must contain at least 32 bytes")
	}
	cfg, err := databaseConfig(render)
	if err != nil {
		log.Fatal(err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		log.Fatal("could not initialize rental pool")
	}
	defer pool.Close()
	transport, err := kafkaTransport(render)
	if err != nil {
		log.Fatal(err)
	}
	writer := &kafka.Writer{
		Addr: kafka.TCP(platform.Brokers()...), Transport: transport,
		Balancer: &kafka.Murmur2Balancer{}, BatchSize: 1, RequiredAcks: kafka.RequireAll,
		WriteTimeout: 5 * time.Second, MaxAttempts: 2, AllowAutoTopicCreation: true,
	}
	defer writer.Close()
	done := make(chan struct{})
	go func() { defer close(done); relay(ctx, pool, writer) }()
	server := http.Server{
		Addr:              ":" + platform.Env("PORT", "8080"),
		Handler:           routes(pool, []byte(secret), render || os.Getenv("CORS_ORIGINS") != ""),
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 30 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 60 * time.Second,
	}
	go func() {
		if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdown); err != nil {
		log.Println("rental shutdown timed out")
	}
	<-done
}
