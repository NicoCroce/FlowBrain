package application

type Bus struct {
	handlers map[string]any
}

func (b *Bus) Dispatch(command any) error {
	return nil
}
