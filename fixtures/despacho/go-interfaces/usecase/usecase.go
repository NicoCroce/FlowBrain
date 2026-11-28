package usecase

import "database/sql"

// Handler lo implementan varios casos de uso; Execute los corre con el mismo manejo de errores.
type Handler interface {
	Handle(id string) error
}

type CreateOrder struct{ DB *sql.DB }

func (u CreateOrder) Handle(id string) error {
	_, err := u.DB.Exec("INSERT INTO orders (id) VALUES ($1)", id)
	return err
}

type CloseSession struct{ DB *sql.DB }

func (u CloseSession) Handle(id string) error {
	_, err := u.DB.Exec("DELETE FROM sessions WHERE id = $1", id)
	return err
}

func Execute(h Handler, id string) error {
	if err := h.Handle(id); err != nil {
		return err
	}
	return nil
}
