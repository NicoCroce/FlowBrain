package domain

import (
	"context"
	"sync"
)

type Notifier interface {
	Notify(ctx context.Context, user *User) error
}

type EmailNotifier struct {
	From string
}

func (n *EmailNotifier) Notify(ctx context.Context, user *User) error {
	return nil
}

type Sender struct {
	Number string
}

type SmsNotifier struct {
	Sender
	retries int
}

func (n SmsNotifier) Notify(ctx context.Context, user *User) error {
	return nil
}

type LocalCache struct {
	mu    sync.Mutex
	items map[string]string
}

func NewLocalCache() *LocalCache {
	return &LocalCache{items: map[string]string{}}
}

func (c *LocalCache) Invalidate(key string) {
	c.mu.Lock()
	delete(c.items, key)
	c.mu.Unlock()
}
