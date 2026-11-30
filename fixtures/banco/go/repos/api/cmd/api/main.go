package main

import (
	"database/sql"
	"log"
	"net/http"
	"os"

	"github.com/gin-gonic/gin"
	_ "github.com/lib/pq"

	"example.com/biblioteca/internal/service"
	"example.com/biblioteca/internal/store"
	"example.com/biblioteca/internal/web"
)

func main() {
	db, err := sql.Open("postgres", os.Getenv("DATABASE_URL"))
	if err != nil {
		log.Fatal(err)
	}

	userService := service.NewUserService(&store.PostgresUserStore{DB: db})
	loanRepo := &store.LoanRepository{BaseRepository: store.BaseRepository{DB: db}}
	loanService := service.NewLoanService(loanRepo, &store.BookRepository{DB: db})
	userHandler := &web.UserHandler{Service: userService}
	loanHandler := &web.LoanHandler{Service: loanService}

	r := gin.New()
	r.Use(gin.Recovery())

	api := r.Group("/api")
	v1 := api.Group("/v1")

	users := v1.Group("/users")
	users.GET("/:id", userHandler.Get)
	users.POST("", userHandler.Create)

	loans := v1.Group("/loans")
	loans.Use(web.AuthRequired())
	loans.POST("", loanHandler.Create)
	loans.POST("/:id/return", loanHandler.Return)
	loans.GET("/overdue", func(c *gin.Context) {
		overdue, err := loanService.Overdue()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, overdue)
	})

	// El chequeo de salud va en un servidor aparte, con net/http puro, para que no dependa de gin.
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", healthz)
	go func() {
		log.Fatal(http.ListenAndServe(":8081", mux))
	}()

	log.Fatal(r.Run(":8080"))
}
