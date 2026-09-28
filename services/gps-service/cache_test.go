package main

import (
	"testing"
	"time"
)

func TestL1Cache(t *testing.T) {
	cache := &L1Cache{
		items: make(map[string]cacheItem),
	}

	tests := []struct {
		name     string
		key      string
		value    interface{}
		ttl      time.Duration
		sleep    time.Duration
		expected interface{}
		found    bool
	}{
		{
			name:     "set and get successfully",
			key:      "key1",
			value:    "value1",
			ttl:      time.Minute,
			sleep:    0,
			expected: "value1",
			found:    true,
		},
		{
			name:     "get non-existent key",
			key:      "key2",
			value:    "value2",
			ttl:      time.Minute,
			sleep:    0,
			expected: nil,
			found:    false,
		},
		{
			name:     "get expired key",
			key:      "key3",
			value:    "value3",
			ttl:      10 * time.Millisecond,
			sleep:    20 * time.Millisecond,
			expected: nil,
			found:    false,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if tt.name != "get non-existent key" {
				cache.Set(tt.key, tt.value, tt.ttl)
			}
			
			if tt.sleep > 0 {
				time.Sleep(tt.sleep)
			}

			if tt.name == "get non-existent key" {
				// Don't set, just try to get a non existent one
				val, found := cache.Get("missing_key")
				if found != tt.found {
					t.Errorf("expected found %v, got %v", tt.found, found)
				}
				if val != tt.expected {
					t.Errorf("expected value %v, got %v", tt.expected, val)
				}
			} else {
				val, found := cache.Get(tt.key)
				if found != tt.found {
					t.Errorf("expected found %v, got %v", tt.found, found)
				}
				if val != tt.expected {
					t.Errorf("expected value %v, got %v", tt.expected, val)
				}
			}
		})
	}
}
