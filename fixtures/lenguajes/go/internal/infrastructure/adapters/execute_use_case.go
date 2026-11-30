package adapters

import "context"

func ExecuteUseCase[T any](ctx context.Context, fn func(context.Context) (T, error)) (T, error) {
	return fn(ctx)
}
