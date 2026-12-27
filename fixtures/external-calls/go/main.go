package main

import (
	"github.com/gin-gonic/gin"

	"example.com/shop/auth"
)

func main() {
	r := gin.Default()
	h := auth.NewHandler(auth.NewService(auth.NewRepository()))
	r.POST("/auth/restore", h.Restore)
	r.POST("/auth/logout", h.Logout)
	r.Run()
}
