package application

import (
	"context"

	"example.com/usuarios/internal/domain"
	"example.com/usuarios/internal/infrastructure/adapters"
)

type UserRepository interface {
	FindByID(ctx context.Context, id string) (*domain.User, error)
	FindByEmail(ctx context.Context, email string) (*domain.User, error)
	Save(ctx context.Context, email string) (*domain.User, error)
}

var cache = domain.NewLocalCache()

type UserService struct {
	repo     UserRepository
	notifier domain.Notifier
	bus      *Bus
}

func NewUserService(repo UserRepository, notifier domain.Notifier, bus *Bus) *UserService {
	return &UserService{repo: repo, notifier: notifier, bus: bus}
}

func (s *UserService) FindUser(ctx context.Context, id string) (*domain.User, error) {
	return adapters.ExecuteUseCase(ctx, func(ctx context.Context) (*domain.User, error) {
		return s.repo.FindByID(ctx, id)
	})
}

func (s *UserService) RegisterUser(ctx context.Context, email string) (*domain.User, error) {
	user, err := s.repo.FindByEmail(ctx, email)
	if err != nil {
		user, err = s.repo.Save(ctx, email)
	}
	s.notifier.Notify(ctx, user)
	s.bus.Dispatch(CreateUserCommand{Email: email})
	cache.Invalidate(email)
	return user, err
}
