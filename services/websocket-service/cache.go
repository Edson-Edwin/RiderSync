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

// Bounds both retained keys and expired values without a permanent sweeper goroutine.
const maxCacheEntries = 512

func (c *L1Cache) Set(key string, value bool, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := time.Now()
	var oldestKey string
	var oldest time.Time
	for k, item := range c.items {
		if !now.Before(item.expiresAt) {
			delete(c.items, k)
			continue
		}
		if oldest.IsZero() || item.expiresAt.Before(oldest) {
			oldestKey, oldest = k, item.expiresAt
		}
	}
	if _, exists := c.items[key]; !exists && len(c.items) >= maxCacheEntries {
		delete(c.items, oldestKey)
	}
	c.items[key] = cacheItem{value: value, expiresAt: now.Add(ttl)}
}

func (c *L1Cache) Get(key string) (bool, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	item, found := c.items[key]
	if !found {
		return false, false
	}
	if !time.Now().Before(item.expiresAt) {
		delete(c.items, key)
		return false, false
	}
	return item.value, true
}
