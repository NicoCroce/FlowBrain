package store

import (
	"context"
	"errors"
	"sync"

	"example.com/biblioteca/internal/model"
)

// MemoryUserStore guarda los usuarios en memoria (para correr sin base).
type MemoryUserStore struct {
	mu    sync.Mutex
	users []model.User
}

func (s *MemoryUserStore) FindByID(ctx context.Context, id int64) (*model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.users {
		if s.users[i].ID == id {
			return &s.users[i], nil
		}
	}
	return nil, errors.New("user not found")
}

func (s *MemoryUserStore) FindByEmail(ctx context.Context, email string) (*model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i := range s.users {
		if s.users[i].Email == email {
			return &s.users[i], nil
		}
	}
	return nil, errors.New("user not found")
}

func (s *MemoryUserStore) Create(ctx context.Context, name, email string) (*model.User, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	user := model.User{ID: int64(len(s.users) + 1), Name: name, Email: email}
	s.users = append(s.users, user)
	return &user, nil
}
