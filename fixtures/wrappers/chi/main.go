package main

import (
	"net/http"

	"github.com/go-chi/chi/v5"
)

func main() {
	r := chi.NewRouter()
	r.Use(Logger)
	r.Route("/users", func(r chi.Router) {
		r.Get("/{id}", GetUser)
		r.Group(func(r chi.Router) {
			r.Use(RequireAdmin) // } una llave en un comentario no cierra el grupo
			r.Post("/", CreateUser)
			r.Route("/{id}/roles", func(r chi.Router) {
				r.Put("/", SetRoles)
			})
		})
		r.Delete("/{id}", DeleteUser)
	})
	r.With(RateLimit).Group(func(r chi.Router) {
		r.Get("/search", Search)
	})
	r.Get("/public", Public)
	http.ListenAndServe(":8080", r)
}
