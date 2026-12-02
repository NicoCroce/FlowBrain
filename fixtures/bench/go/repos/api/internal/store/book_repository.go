package store

import (
	"database/sql"
	"errors"
)

var ErrBookTaken = errors.New("book already on loan")

type BookRepository struct {
	DB *sql.DB
}

func (r *BookRepository) Reserve(bookID int64) error {
	res, err := r.DB.Exec("UPDATE books SET available = false WHERE id = $1 AND available = true", bookID)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrBookTaken
	}
	return nil
}
