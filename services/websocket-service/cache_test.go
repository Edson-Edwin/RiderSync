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
		name       string
		key        string
		val        bool
		ttl        time.Duration
		sleep      time.Duration
		wantFound  bool
		wantVal    bool
	}{
		{
			name:      "set and get valid item",
			key:       "user1",
			val:       true,
			ttl:       time.Minute,
			wantFound: true,
			wantVal:   true,
		},
		{
			name:      "get non-existent item",
			key:       "user2",
			wantFound: false,
		},
		{
			name:      "expired item",
			key:       "user3",
			val:       true,
			ttl:       time.Millisecond * 10,
			sleep:     time.Millisecond * 50,
			wantFound: false,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if tc.ttl > 0 {
				cache.Set(tc.key, tc.val, tc.ttl)
			}
			if tc.sleep > 0 {
				time.Sleep(tc.sleep)
			}
			val, found := cache.Get(tc.key)
			if found != tc.wantFound {
				t.Errorf("expected found %v, got %v", tc.wantFound, found)
			}
			if found && val != tc.wantVal {
				t.Errorf("expected val %v, got %v", tc.wantVal, val)
			}
		})
	}
}
