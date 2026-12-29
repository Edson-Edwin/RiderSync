package main

import (
	"context"
	"crypto/tls"
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
	"github.com/ridersync/platform"
	"github.com/segmentio/kafka-go"
)

type service struct {
	pool      *pgxpool.Pool
	redis     *redis.Client
	kafka     *kafka.Writer
	key       []byte
	ttl       time.Duration
	internal  string
	direct    bool
	notify    chan struct{}
	authority bool
}

var env = platform.Env

func database(render bool) (*pgxpool.Config, error) {
	raw := os.Getenv("DATABASE_URL")
	spring := raw == ""
	if spring {
		raw = strings.TrimPrefix(env("SPRING_DATASOURCE_URL", "postgresql://localhost:5432/roadsync_db"), "jdbc:")
	}
	u, err := url.Parse(raw)
	if err != nil {
		return nil, err
	}
	q := u.Query()
	q.Del("currentSchema")
	u.RawQuery = q.Encode()
	c, err := pgxpool.ParseConfig(u.String())
	if err != nil {
		return nil, err
	}
	if spring {
		c.ConnConfig.User = env("SPRING_DATASOURCE_USERNAME", env("PGUSER", "roadsync"))
		c.ConnConfig.Password = env("SPRING_DATASOURCE_PASSWORD", env("PGPASSWORD", "roadsync_password"))
	}
	c.ConnConfig.RuntimeParams["search_path"] = "auth_schema"
	c.ConnConfig.RuntimeParams["timezone"] = "UTC"
	c.MaxConnIdleTime = 5 * time.Minute
	c.MaxConnLifetime = 20 * time.Minute
	c.MaxConns = 5
	if render {
		c.MaxConns = 3
	}
	if n, err := strconv.ParseInt(os.Getenv("SPRING_DATASOURCE_HIKARI_MAXIMUM_POOL_SIZE"), 10, 32); err == nil && n > 0 {
		c.MaxConns = int32(n)
	}
	return c, nil
}

func redisConfig(render bool) (*redis.Options, error) {
	host := env("SPRING_DATA_REDIS_HOST", env("REDIS_HOST", "localhost"))
	port := env("SPRING_DATA_REDIS_PORT", env("REDIS_PORT", "6379"))
	scheme := "redis"
	if strings.EqualFold(env("SPRING_DATA_REDIS_SSL_ENABLED", env("REDIS_SSL", strconv.FormatBool(render))), "true") {
		scheme = "rediss"
	}
	opts, err := platform.RedisOptions(scheme + "://" + net.JoinHostPort(host, port))
	if err != nil {
		return nil, err
	}
	if opts.Password == "" {
		opts.Password = env("SPRING_DATA_REDIS_PASSWORD", os.Getenv("REDIS_PASSWORD"))
	}
	if opts.Username == "" {
		opts.Username = env("SPRING_DATA_REDIS_USERNAME", os.Getenv("REDIS_USERNAME"))
	}
	if opts.TLSConfig != nil {
		opts.TLSConfig.MinVersion = tls.VersionTLS12
	}
	return opts, nil
}

func renderProfile() bool {
	return platform.Hosted() || strings.Contains(","+os.Getenv("SPRING_PROFILES_ACTIVE")+",", ",render,")
}

func main() {
	render := renderProfile()
	s := &service{key: []byte(os.Getenv("JWT_SECRET")), internal: os.Getenv("INTERNAL_API_TOKEN"), notify: make(chan struct{}, 1), authority: strings.EqualFold(os.Getenv("REALTIME_AUTHORITY_ENABLED"), "true")}
	if len(s.key) < 32 || strings.TrimSpace(string(s.key)) == "" {
		log.Fatal("JWT_SECRET requires at least 32 bytes")
	}
	if render && (len(s.internal) < 32 || env("CORS_ORIGINS", "") == "" || strings.Contains(os.Getenv("CORS_ORIGINS"), "*")) {
		log.Fatal("Set INTERNAL_API_TOKEN (32+ bytes) and explicit CORS_ORIGINS")
	}
	ms, err := strconv.ParseInt(env("JWT_EXPIRATION_MS", "600000"), 10, 64)
	if err != nil || ms < 1 {
		log.Fatal("Invalid JWT_EXPIRATION_MS")
	}
	s.ttl = time.Duration(ms) * time.Millisecond
	s.direct = env("EMAIL_DELIVERY_MODE", map[bool]string{true: "direct", false: "kafka"}[render]) == "direct"
	if s.direct && (os.Getenv("BREVO_API_KEY") == "" || os.Getenv("EMAIL_FROM") == "") {
		log.Fatal("Direct email requires BREVO_API_KEY and EMAIL_FROM")
	}
	cfg, err := database(render)
	if err != nil {
		log.Fatal("Invalid PostgreSQL configuration")
	}
	opts, err := redisConfig(render)
	if err != nil {
		log.Fatal("Invalid Redis configuration")
	}
	if render && os.Getenv("KAFKA_SECURITY_PROTOCOL") == "" {
		os.Setenv("KAFKA_SECURITY_PROTOCOL", "SASL_SSL")
	}
	transport, err := platform.Transport()
	if err != nil {
		log.Fatal("Invalid Kafka configuration")
	}
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	s.pool, err = pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		log.Fatal("Cannot open PostgreSQL pool")
	}
	defer s.pool.Close()
	s.redis = redis.NewClient(opts)
	defer s.redis.Close()
	s.kafka = kafkaWriter(transport)
	defer s.kafka.Close()
	done := make(chan struct{})
	repaired := make(chan struct{})
	go func() { defer close(repaired); s.repairLoop(ctx) }()
	go func() { defer close(done); s.outbox(ctx) }()
	server := &http.Server{Addr: ":" + env("PORT", env("SERVER_PORT", "8081")), Handler: s.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second, IdleTimeout: 60 * time.Second, WriteTimeout: 45 * time.Second}
	go func() {
		if err := server.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
			log.Printf("Auth HTTP server failed: %v", err)
			stop()
		}
	}()
	<-ctx.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	_ = server.Shutdown(shutdown)
	<-done
	<-repaired
}

func kafkaWriter(transport *kafka.Transport) *kafka.Writer {
	return &kafka.Writer{Addr: kafka.TCP(platform.Brokers()...), Transport: transport, RequiredAcks: kafka.RequireAll, MaxAttempts: 3, BatchSize: 1, WriteTimeout: 5 * time.Second, Balancer: &kafka.Murmur2Balancer{}, AllowAutoTopicCreation: true}
}
