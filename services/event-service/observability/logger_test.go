package observability

import (
	"testing"
)

func TestInitLogger(t *testing.T) {
	InitLogger()

	if Log == nil {
		t.Fatal("Expected Log to be initialized, got nil")
	}

	// Should not panic
	Sync()
}

func TestSync_NilLogger(t *testing.T) {
	initialLogger := Log
	defer func() {
		Log = initialLogger
	}()

	Log = nil
	// Should not panic
	Sync()
}
