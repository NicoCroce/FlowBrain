package internal

import (
	"context"
	"os"

	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

type Cache struct {
	rdb *redis.Client
}

func NewCache() *Cache {
	rdb := redis.NewClient(&redis.Options{Addr: os.Getenv("REDIS_ADDR")})
	return &Cache{rdb: rdb}
}

func (c *Cache) Save(ctx context.Context, value string) (string, error) {
	key := uuid.NewString()
	return key, c.rdb.Set(ctx, key, value, 0).Err()
}
