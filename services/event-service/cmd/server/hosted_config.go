package main

import (
	"fmt"
	"net/url"
	"os"
	"strings"
)

func validateHostedConfig() error {
	if os.Getenv("APP_ENV") != "production" {
		return nil
	}
	if len(os.Getenv("JWT_SECRET")) < 32 {
		return fmt.Errorf("JWT_SECRET must contain at least 32 bytes")
	}
	for _, raw := range strings.Split(os.Getenv("CORS_ORIGINS"), ",") {
		origin, err := url.Parse(strings.TrimSpace(raw))
		if err != nil || origin.Scheme != "https" || origin.Host == "" || origin.User != nil || origin.Path != "" || origin.RawQuery != "" || origin.Fragment != "" {
			return fmt.Errorf("CORS_ORIGINS requires exact HTTPS origins")
		}
	}
	db, err := url.Parse(os.Getenv("DB_URL"))
	if err != nil || db.Host == "" || (db.Scheme != "postgres" && db.Scheme != "postgresql") || db.Query().Get("sslmode") != "verify-full" {
		return fmt.Errorf("DB_URL requires PostgreSQL with sslmode=verify-full")
	}
	cache, err := url.Parse(os.Getenv("REDIS_URL"))
	if err != nil || cache.Scheme != "rediss" || cache.Host == "" {
		return fmt.Errorf("REDIS_URL requires rediss://")
	}
	if os.Getenv("KAFKA_SECURITY_PROTOCOL") != "SASL_SSL" || os.Getenv("KAFKA_USERNAME") == "" || os.Getenv("KAFKA_PASSWORD") == "" || os.Getenv("KAFKA_CA_PEM") == "" {
		return fmt.Errorf("hosted Kafka requires SASL_SSL credentials and CA")
	}
	return nil
}
