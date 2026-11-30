package service

import (
	"context"
	"reflect"

	"example.com/biblioteca/internal/model"
	"example.com/biblioteca/internal/store"
)

type UserService struct {
	store store.UserStore
	// Hooks los cargan los plugins que cada instalación enlaza en el binario; el nombre del método se arma con el evento.
	Hooks map[string]interface{}
}

func NewUserService(s store.UserStore) *UserService {
	return &UserService{store: s, Hooks: map[string]interface{}{}}
}

func (s *UserService) Get(ctx context.Context, id int64) (*model.User, error) {
	return s.store.FindByID(ctx, id)
}

func (s *UserService) Register(ctx context.Context, name, email string) (*model.User, error) {
	user, err := s.store.Create(ctx, name, email)
	if err != nil {
		// El email ya estaba registrado: se devuelve el usuario existente.
		return s.store.FindByEmail(ctx, email)
	}
	s.fire("Registered", user)
	return user, nil
}

func (s *UserService) fire(event string, user *model.User) {
	for _, hook := range s.Hooks {
		method := reflect.ValueOf(hook).MethodByName("On" + event)
		if method.IsValid() {
			method.Call([]reflect.Value{reflect.ValueOf(user)})
		}
	}
}
