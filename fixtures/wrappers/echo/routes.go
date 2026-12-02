package api

import "github.com/labstack/echo/v4"

func Routes() *echo.Echo {
	e := echo.New()
	e.Use(middleware.Logger())
	admin := e.Group("/admin", RequireAdmin)
	admin.Use(AuditLog)
	admin.GET("/stats", Stats)
	e.GET("/public", Public, CacheControl)
	return e
}

// Otro grupo con el mismo nombre de variable en otra función: lo de `admin` de arriba no lo envuelve.
func Others(e *echo.Echo) {
	admin := e.Group("/v2")
	admin.GET("/items", Items)
}
