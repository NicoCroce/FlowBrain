package internal

import "github.com/gin-gonic/gin"

func Rutas() *gin.Engine {
	r := gin.Default()
	r.Use(CORS())
	r.GET("/salud", Salud)
	api := r.Group("/api", RequireAuth())
	api.Use(RateLimit())
	api.GET("/pedidos", Listar)
	api.POST("/pedidos", ValidarPedido(), Crear)
	return r
}
