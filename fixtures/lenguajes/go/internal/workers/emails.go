package workers

import (
	"context"
	"log"

	"example.com/usuarios/internal/domain"
)

type Consumer interface {
	Subscribe(queue string, handler func(ctx context.Context, msg []byte) error)
}

type WelcomeWorker struct {
	notifier domain.Notifier
}

func (w *WelcomeWorker) Register(consumer Consumer) {
	consumer.Subscribe("emails", w.SendWelcome)
}

func (w *WelcomeWorker) SendWelcome(ctx context.Context, msg []byte) error {
	user := &domain.User{Email: string(msg)}
	if err := w.notifier.Notify(ctx, user); err != nil {
		w.logFailure(err)
		return err
	}
	return nil
}

func (w *WelcomeWorker) logFailure(err error) {
	log.Printf("welcome failed: %v", err)
}
