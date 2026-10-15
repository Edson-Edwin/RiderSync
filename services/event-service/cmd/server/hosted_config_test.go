package main

import "testing"

func TestHostedConfigurationRejectsInsecureDefaults(t *testing.T) {
	values := map[string]string{"APP_ENV": "production", "JWT_SECRET": "test-only-secret-with-at-least-32-characters", "CORS_ORIGINS": "https://frontend.example", "DB_URL": "postgres://user:pass@db.example/db?sslmode=verify-full", "REDIS_URL": "rediss://user:pass@cache.example:1234", "KAFKA_SECURITY_PROTOCOL": "SASL_SSL", "KAFKA_USERNAME": "test", "KAFKA_PASSWORD": "test", "KAFKA_CA_PEM": "certificate-validated-by-client"}
	for key, value := range values {
		t.Setenv(key, value)
	}
	if err := validateHostedConfig(); err != nil {
		t.Fatal(err)
	}
	for key, bad := range map[string]string{"JWT_SECRET": "short", "CORS_ORIGINS": "*", "DB_URL": "postgres://db.example/db?sslmode=require", "REDIS_URL": "redis://localhost:6379", "KAFKA_SECURITY_PROTOCOL": "PLAINTEXT"} {
		t.Run(key, func(t *testing.T) {
			t.Setenv(key, bad)
			if validateHostedConfig() == nil {
				t.Fatal("insecure hosted setting accepted")
			}
		})
	}
}
