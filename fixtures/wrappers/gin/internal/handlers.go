package internal

import "github.com/gin-gonic/gin"

func CORS() gin.HandlerFunc        { return func(c *gin.Context) {} }
func RequireAuth() gin.HandlerFunc { return func(c *gin.Context) {} }
func RateLimit() gin.HandlerFunc   { return func(c *gin.Context) {} }
func ValidateOrder() gin.HandlerFunc {
	return func(c *gin.Context) {}
}
func Health(c *gin.Context)  {}
func List(c *gin.Context) {}
func Create(c *gin.Context)  {}
