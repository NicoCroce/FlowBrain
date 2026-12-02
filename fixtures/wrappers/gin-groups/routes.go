package internal

import "github.com/gin-gonic/gin"

func Routes() *gin.Engine {
	r := gin.New()
	admin := r.Group("/admin")
	admin.Use(Auth())
	{
		admin.GET("/panel", Panel)
	}
	r.GET("/public", Public)
	return r
}
