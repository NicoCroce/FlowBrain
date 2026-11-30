package main

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"example.com/usuarios/internal/api"
	app "example.com/usuarios/internal/application"
	"example.com/usuarios/internal/domain"
	"example.com/usuarios/internal/infrastructure"
)

func main() {
	repo := &infrastructure.PgUserRepository{}
	var notifier domain.Notifier = &domain.EmailNotifier{From: "noreply@example.com"}
	svc := app.NewUserService(repo, notifier, &app.Bus{})
	h := &api.UserHandler{Service: svc}
	r := chi.NewRouter()
	r.Route("/users", func(r chi.Router) {
		r.Get("/{id}", h.GetUser)
		r.Group(func(r chi.Router) {
			r.Use(RequireAdmin)
			r.Post("/", h.CreateUser)
		})
	})
	http.ListenAndServe(":8080", r)
}
