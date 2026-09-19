package main

import (
	"sync"
	"time"
)

// L1Cache is a simple thread-safe in-memory cache with TTL.
type L1Cache struct {
	mu    sync.RWMutex
	items map[string]cacheItem
}

type cacheItem struct {
	value     bool
	expiresAt time.Time
}

var localMemberCache = &L1Cache{
	items: make(map[string]cacheItem),
}

func (c *L1Cache) Set(key string, value bool, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.items[key] = cacheItem{
		value:     value,
		expiresAt: time.Now().Add(ttl),
	}
}

func (c *L1Cache) Get(key string) (bool, bool) {
	c.mu.RLock()
	item, found := c.items[key]
	c.mu.RUnlock()

	if !found {
		return false, false
	}
	if time.Now().After(item.expiresAt) {
		// Lazily delete expired item
		c.mu.Lock()
		delete(c.items, key)
		c.mu.Unlock()
		return false, false
	}
	return item.value, true
}
