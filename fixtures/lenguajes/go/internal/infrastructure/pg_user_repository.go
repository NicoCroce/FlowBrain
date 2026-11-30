package infrastructure

import (
	"context"
	"database/sql"

	"example.com/usuarios/internal/domain"
)

type PgUserRepository struct {
	db *sql.DB
}

func (r *PgUserRepository) FindByID(ctx context.Context, id string) (*domain.User, error) {
	user := domain.User{}
	err := r.db.QueryRowContext(ctx, `SELECT id, email FROM users WHERE id = $1`, id).Scan(&user.ID, &user.Email)
	return &user, err
}

func (r *PgUserRepository) FindByEmail(ctx context.Context, email string) (*domain.User, error) {
	rows, err := r.db.Query("SELECT id, email FROM users WHERE email = $1", email)
	if err != nil {
		return nil, err
	}
	var user domain.User
	for rows.Next() {
		rows.Scan(&user.ID, &user.Email)
	}
	return &user, nil
}

func (r *PgUserRepository) Save(ctx context.Context, email string) (*domain.User, error) {
	_, err := r.db.ExecContext(ctx, "INSERT INTO users (email) VALUES ($1)", email)
	return &domain.User{Email: email}, err
}
