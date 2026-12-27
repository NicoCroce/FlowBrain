package auth

import (
	"bytes"
	"net/http"
	"os"

	"example.com/metrics"
	"github.com/gin-gonic/gin"
)

type Repository struct{}

func NewRepository() *Repository { return &Repository{} }

func (r *Repository) RestorePassword(mail string) error {
	_, err := http.Post(os.Getenv("PORTAL_BASE_URL")+"/user/reset", "application/json", bytes.NewBufferString(mail))
	return err
}

type Service struct{ repo *Repository }

func NewService(repo *Repository) *Service { return &Service{repo: repo} }

func (s *Service) RestorePassword(mail string) error { return s.repo.RestorePassword(mail) }

type Handler struct{ service *Service }

func NewHandler(service *Service) *Handler { return &Handler{service: service} }

func (h *Handler) Restore(c *gin.Context) {
	h.service.RestorePassword(c.Query("mail"))
	c.JSON(200, gin.H{"ok": true})
}

func (h *Handler) Logout(c *gin.Context) {
	c.SetCookie("auth_token", "", -1, "/", "", true, true)
	c.JSON(200, gin.H{"message": "bye"})
}

func (h *Handler) Version(c *gin.Context) {
	c.JSON(200, gin.H{"version": os.Getenv("APP_VERSION")})
}

func (h *Handler) Metric(c *gin.Context) {
	c.JSON(200, gin.H{"total": metrics.Count()})
}
