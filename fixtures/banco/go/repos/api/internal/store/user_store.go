package store

import (
	"context"
	"database/sql"

	"example.com/biblioteca/internal/model"
)

type UserStore interface {
	FindByID(ctx context.Context, id int64) (*model.User, error)
	FindByEmail(ctx context.Context, email string) (*model.User, error)
	Create(ctx context.Context, name, email string) (*model.User, error)
}

type PostgresUserStore struct {
	DB *sql.DB
}

func (s *PostgresUserStore) FindByID(ctx context.Context, id int64) (*model.User, error) {
	user := model.User{}
	err := s.DB.QueryRow("SELECT id, name FROM users WHERE id = $1", id).Scan(&user.ID, &user.Name)
	return &user, err
}

func (s *PostgresUserStore) FindByEmail(ctx context.Context, email string) (*model.User, error) {
	user := model.User{Email: email}
	err := s.DB.QueryRow("SELECT id, name FROM users WHERE email = $1", email).Scan(&user.ID, &user.Name)
	return &user, err
}

func (s *PostgresUserStore) Create(ctx context.Context, name, email string) (*model.User, error) {
	_, err := s.DB.Exec("INSERT INTO users (name, email) VALUES ($1, $2)", name, email)
	if err != nil {
		return nil, err
	}
	return &model.User{Name: name, Email: email}, nil
}
