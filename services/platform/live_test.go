package platform

import "testing"

func TestAuthorityMode(t *testing.T) {
	t.Setenv("REALTIME_AUTHORITY_ENABLED", "TRUE")
	t.Setenv("TELEMETRY_MODE", "")
	if mode, err := TelemetryMode(); err != nil || mode != "redis" {
		t.Fatal("authority requires Redis")
	}
	t.Setenv("TELEMETRY_MODE", "kafka")
	if _, err := TelemetryMode(); err == nil {
		t.Fatal("authority cannot also write legacy telemetry")
	}
	t.Setenv("REALTIME_AUTHORITY_ENABLED", "typo")
	if _, err := TelemetryMode(); err == nil {
		t.Fatal("invalid migration switch")
	}
	t.Setenv("REALTIME_AUTHORITY_ENABLED", "false")
	if mode, err := TelemetryMode(); err != nil || mode != "kafka" {
		t.Fatal("legacy mode unavailable")
	}
}
