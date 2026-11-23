// Package platform holds deployment configuration shared by the Go services.
package platform

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/redis/go-redis/v9"
	"github.com/segmentio/kafka-go"
	"github.com/segmentio/kafka-go/sasl"
	"github.com/segmentio/kafka-go/sasl/plain"
	"github.com/segmentio/kafka-go/sasl/scram"
)

func Env(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
func Hosted() bool { return os.Getenv("APP_ENV") == "production" || os.Getenv("APP_ENV") == "render" }
func Brokers() []string {
	raw := Env("KAFKA_BOOTSTRAP_SERVERS", Env("KAFKA_BROKERS", Env("KAFKA_BROKER", "localhost:9092")))
	var result []string
	for _, host := range strings.Split(raw, ",") {
		if host = strings.TrimSpace(host); host != "" {
			result = append(result, host)
		}
	}
	return result
}
func KafkaSecurity() (*tls.Config, sasl.Mechanism, error) {
	protocol := Env("KAFKA_SECURITY_PROTOCOL", "PLAINTEXT")
	if Hosted() && protocol != "SASL_SSL" && protocol != "SSL" {
		return nil, nil, fmt.Errorf("hosted Kafka requires TLS")
	}
	if protocol != "PLAINTEXT" && protocol != "SSL" && protocol != "SASL_SSL" && protocol != "SASL_PLAINTEXT" {
		return nil, nil, fmt.Errorf("unsupported Kafka security protocol")
	}
	var tlsConfig *tls.Config
	if protocol == "SSL" || protocol == "SASL_SSL" {
		tlsConfig = &tls.Config{MinVersion: tls.VersionTLS12}
		if pem := os.Getenv("KAFKA_CA_PEM"); pem != "" {
			roots, err := x509.SystemCertPool()
			if err != nil {
				roots = x509.NewCertPool()
			}
			if !roots.AppendCertsFromPEM([]byte(pem)) {
				return nil, nil, fmt.Errorf("invalid Kafka CA certificate")
			}
			tlsConfig.RootCAs = roots
		}
	}
	var mechanism sasl.Mechanism
	if strings.HasPrefix(protocol, "SASL_") {
		user, pass := os.Getenv("KAFKA_USERNAME"), os.Getenv("KAFKA_PASSWORD")
		if user == "" || pass == "" {
			return nil, nil, fmt.Errorf("Kafka SASL credentials required")
		}
		var err error
		switch Env("KAFKA_SASL_MECHANISM", "SCRAM-SHA-256") {
		case "SCRAM-SHA-256":
			mechanism, err = scram.Mechanism(scram.SHA256, user, pass)
		case "SCRAM-SHA-512":
			mechanism, err = scram.Mechanism(scram.SHA512, user, pass)
		case "PLAIN":
			mechanism = plain.Mechanism{Username: user, Password: pass}
		default:
			return nil, nil, fmt.Errorf("unsupported Kafka SASL mechanism")
		}
		if err != nil {
			return nil, nil, err
		}
	}
	return tlsConfig, mechanism, nil
}
func Dialer() (*kafka.Dialer, error) {
	t, s, err := KafkaSecurity()
	return &kafka.Dialer{Timeout: 5 * time.Second, DualStack: true, TLS: t, SASLMechanism: s}, err
}
func Transport() (*kafka.Transport, error) {
	t, s, err := KafkaSecurity()
	return &kafka.Transport{DialTimeout: 5 * time.Second, IdleTimeout: 30 * time.Second, TLS: t, SASL: s}, err
}
func RedisOptions(address string) (*redis.Options, error) {
	raw := Env("REDIS_URL", address)
	var options *redis.Options
	var err error
	if strings.Contains(raw, "://") {
		options, err = redis.ParseURL(raw)
	} else {
		options = &redis.Options{Addr: raw}
	}
	if err != nil {
		return nil, fmt.Errorf("invalid Redis URL")
	}
	if Hosted() && (raw == "" || options.TLSConfig == nil) {
		return nil, fmt.Errorf("hosted Redis requires a rediss:// URL")
	}
	options.ContextTimeoutEnabled = true
	options.MaxRetries = 1
	options.PoolSize = 4
	options.MinIdleConns = 0
	options.DialTimeout = 5 * time.Second
	options.ReadTimeout = 2 * time.Second
	options.WriteTimeout = 2 * time.Second
	options.PoolTimeout = 2 * time.Second
	return options, nil
}
func AllowedOrigin(origin string) bool {
	if origin == "" {
		return true
	}
	for _, allowed := range strings.Split(Env("CORS_ORIGINS", Env("ALLOWED_ORIGINS", Env("ALLOWED_ORIGIN", "http://localhost:3000,http://localhost:3001"))), ",") {
		if strings.TrimSpace(allowed) == origin {
			return true
		}
	}
	return false
}
func CORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		if origin := r.Header.Get("Origin"); origin != "" {
			w.Header().Add("Vary", "Origin")
			if !AllowedOrigin(origin) {
				http.Error(w, "Origin forbidden", http.StatusForbidden)
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, Idempotency-Key, Last-Event-ID, X-Ride-Sharing-Grant")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}
func Sleep(ctx context.Context, d time.Duration) bool {
	timer := time.NewTimer(d)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

// Commit retries the same offset before allowing another fetch. Committing a later
// offset after a failure could otherwise skip an undelivered message on restart.
func Commit(ctx context.Context, r interface {
	CommitMessages(context.Context, ...kafka.Message) error
}, m kafka.Message) bool {
	for {
		if ctx.Err() != nil {
			return false
		}
		if r.CommitMessages(ctx, m) == nil {
			return true
		}
		if !Sleep(ctx, time.Second) {
			return false
		}
	}
}

func ValidateWeb() error {
	if !Hosted() {
		return nil
	}
	origins := os.Getenv("CORS_ORIGINS")
	if origins == "" {
		return fmt.Errorf("CORS_ORIGINS is required")
	}
	for _, raw := range strings.Split(origins, ",") {
		u, err := url.Parse(strings.TrimSpace(raw))
		if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Path != "" || u.RawQuery != "" || u.Fragment != "" {
			return fmt.Errorf("CORS_ORIGINS must contain HTTPS origins")
		}
	}
	u, err := url.Parse(os.Getenv("RIDE_SERVICE_URL"))
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return fmt.Errorf("RIDE_SERVICE_URL must be an HTTPS URL")
	}
	return nil
}
