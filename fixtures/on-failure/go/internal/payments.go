package internal

func Charge(amount int) error {
	if err := Save(amount); err != nil {
		Revert(amount)
		return Adapt(err)
	}
	id, err := Register("charge")
	if err != nil {
		return Adapt(err)
	}
	_ = id
	msg := "if err != nil { no es código }"
	_ = msg
	return nil
}
