package internal

import (
	"net/http"
	"net/smtp"
	"os"
)

func AvisarPorMail(para string, cuerpo []byte) error {
	auth := smtp.PlainAuth("", os.Getenv("SMTP_USER"), os.Getenv("SMTP_PASS"), os.Getenv("SMTP_HOST"))
	return smtp.SendMail(os.Getenv("SMTP_HOST")+":587", auth, "avisos@tienda.com", []string{para}, cuerpo)
}

func Cotizar() (*http.Response, error) {
	return http.Get("https://cotizaciones.bancoejemplo.com/v1/latest")
}
