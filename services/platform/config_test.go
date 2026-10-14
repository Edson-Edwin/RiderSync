package platform

import (
	"context"
	"errors"
	"github.com/segmentio/kafka-go"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHostedTransportFailsClosed(t *testing.T) {
	t.Setenv("APP_ENV", "production")
	t.Setenv("KAFKA_SECURITY_PROTOCOL", "PLAINTEXT")
	if _, _, err := KafkaSecurity(); err == nil {
		t.Fatal("plaintext broker accepted")
	}
	t.Setenv("REDIS_URL", "redis://:secret@localhost:6379")
	if _, err := RedisOptions(""); err == nil {
		t.Fatal("plaintext Redis accepted")
	}
	t.Setenv("REDIS_URL", "rediss://default:secret@example.com:6379")
	options, err := RedisOptions("")
	if err != nil || options.Password != "secret" || options.TLSConfig == nil {
		t.Fatalf("TLS Redis: %v", err)
	}
	t.Setenv("KAFKA_SECURITY_PROTOCOL", "SASL_SSL")
	t.Setenv("KAFKA_USERNAME", "user")
	t.Setenv("KAFKA_PASSWORD", "secret")
	t.Setenv("KAFKA_CA_PEM", "bad pem")
	if _, _, err := KafkaSecurity(); err == nil {
		t.Fatal("invalid CA accepted")
	}
	t.Setenv("KAFKA_CA_PEM", "")
	t.Setenv("KAFKA_SASL_MECHANISM", "SCRAM-SHA-256")
	transport, err := Transport()
	if err != nil || transport.TLS == nil || transport.SASL == nil {
		t.Fatalf("TLS SASL: %v", err)
	}
}
func TestCORSExplicitOrigins(t *testing.T) {
	t.Setenv("CORS_ORIGINS", "https://one.example,https://two.example")
	handler := CORS(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(200) }))
	for _, tc := range []struct {
		origin string
		status int
	}{{"https://two.example", 204}, {"https://evil.example", 403}} {
		req := httptest.NewRequest("OPTIONS", "/api/v1/chat/messages", nil)
		req.Header.Set("Origin", tc.origin)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, req)
		if w.Code != tc.status {
			t.Fatal(w.Code)
		}
		if tc.status == 204 && w.Header().Get("Access-Control-Allow-Origin") != tc.origin {
			t.Fatal("invalid origin response")
		}
	}
}

type failedCommit struct {
	calls  int
	cancel context.CancelFunc
}

func (r *failedCommit) CommitMessages(ctx context.Context, m ...kafka.Message) error {
	r.calls++
	r.cancel()
	return errors.New("broker unavailable")
}
func TestCommitCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r := &failedCommit{cancel: cancel}
	start := time.Now()
	if Commit(ctx, r, kafka.Message{}) {
		t.Fatal("failed commit succeeded")
	}
	if r.calls != 1 || time.Since(start) > time.Second {
		t.Fatal("commit did not cancel")
	}
}
