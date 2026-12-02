package internal

import (
	"net/http"
	"net/smtp"
	"os"
)

func NotifyPorMail(para string, body []byte) error {
	auth := smtp.PlainAuth("", os.Getenv("SMTP_USER"), os.Getenv("SMTP_PASS"), os.Getenv("SMTP_HOST"))
	return smtp.SendMail(os.Getenv("SMTP_HOST")+":587", auth, "notices@shop.com", []string{para}, body)
}

func Quote() (*http.Response, error) {
	return http.Get("https://quotes.bancoejemplo.com/v1/latest")
}
