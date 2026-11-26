package main

import (
	"fmt"
	"github.com/ridersync/platform/identity"
	"net/url"
	"os"
	"strings"
)

func validateHostedConfig() error {
	if os.Getenv("APP_ENV") != "production" {
		return nil
	}
	if err := identity.CheckConfig(os.Getenv("JWT_SECRET")); err != nil {
		return err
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
	if os.Getenv("KAFKA_SECURITY_PROTOCOL") != "SASL_SSL" || os.Getenv("KAFKA_USERNAME") == "" || os.Getenv("KAFKA_PASSWORD") == "" || os.Getenv("KAFKA_CA_PEM") == "" {
		return fmt.Errorf("hosted Kafka requires SASL_SSL credentials and CA")
	}
	return nil
}
