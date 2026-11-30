package application

import "context"

type CreateUserCommand struct {
	Email string
}

type CreateUserHandler struct {
	repo UserRepository
}

func (h *CreateUserHandler) Handle(command CreateUserCommand) error {
	_, err := h.repo.Save(context.Background(), command.Email)
	return err
}
