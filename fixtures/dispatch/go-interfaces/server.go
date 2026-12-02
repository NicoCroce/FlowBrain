package main

import (
	"database/sql"
	"net/http"

	"example.com/dispatch/usecase"
)

type Server struct{ db *sql.DB }

func (s *Server) CreateOrder(w http.ResponseWriter, r *http.Request) {
	_ = usecase.Execute(usecase.CreateOrder{DB: s.db}, r.FormValue("id"))
}

func (s *Server) CloseSession(w http.ResponseWriter, r *http.Request) {
	_ = usecase.Execute(usecase.CloseSession{DB: s.db}, r.PathValue("id"))
}

func (s *Server) Routes(mux *http.ServeMux) {
	mux.HandleFunc("POST /orders", s.CreateOrder)
	mux.HandleFunc("DELETE /sessions/{id}", s.CloseSession)
}
