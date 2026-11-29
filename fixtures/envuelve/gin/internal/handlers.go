package internal

import "github.com/gin-gonic/gin"

func CORS() gin.HandlerFunc        { return func(c *gin.Context) {} }
func RequireAuth() gin.HandlerFunc { return func(c *gin.Context) {} }
func RateLimit() gin.HandlerFunc   { return func(c *gin.Context) {} }
func ValidarPedido() gin.HandlerFunc {
	return func(c *gin.Context) {}
}
func Salud(c *gin.Context)  {}
func Listar(c *gin.Context) {}
func Crear(c *gin.Context)  {}
