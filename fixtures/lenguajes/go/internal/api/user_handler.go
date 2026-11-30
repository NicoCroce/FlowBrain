package api

import (
	"encoding/json"
	"net/http"

	"github.com/go-chi/chi/v5"

	"example.com/usuarios/internal/application"
)

type UserHandler struct {
	Service *application.UserService
}

func (h *UserHandler) GetUser(w http.ResponseWriter, req *http.Request) {
	id := chi.URLParam(req, "id")
	user, err := h.Service.FindUser(req.Context(), id)
	if err != nil {
		h.writeError(w, err)
		return
	}
	json.NewEncoder(w).Encode(user)
}

func (h *UserHandler) CreateUser(w http.ResponseWriter, req *http.Request) {
	user, err := h.Service.RegisterUser(req.Context(), req.FormValue("email"))
	if err != nil {
		h.writeError(w, err)
		return
	}
	if err := json.NewEncoder(w).Encode(user); err != nil {
		h.writeError(w, err)
	} else {
		w.WriteHeader(http.StatusCreated)
	}
}

func (h *UserHandler) writeError(w http.ResponseWriter, err error) {
	http.Error(w, err.Error(), http.StatusInternalServerError)
}
