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

func NuevaCache() *Cache {
	rdb := redis.NewClient(&redis.Options{Addr: os.Getenv("REDIS_ADDR")})
	return &Cache{rdb: rdb}
}

func (c *Cache) Guardar(ctx context.Context, valor string) (string, error) {
	clave := uuid.NewString()
	return clave, c.rdb.Set(ctx, clave, valor, 0).Err()
}
