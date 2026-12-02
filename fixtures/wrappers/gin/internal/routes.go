package internal

import "github.com/gin-gonic/gin"

func Routes() *gin.Engine {
	r := gin.Default()
	r.Use(CORS())
	r.GET("/health", Health)
	api := r.Group("/api", RequireAuth())
	api.Use(RateLimit())
	api.GET("/orders", List)
	api.POST("/orders", ValidateOrder(), Create)
	return r
}
