package internal

func Cobrar(monto int) error {
	if err := Guardar(monto); err != nil {
		Revertir(monto)
		return Adaptar(err)
	}
	id, err := Registrar("cobro")
	if err != nil {
		return Adaptar(err)
	}
	_ = id
	msg := "if err != nil { no es código }"
	_ = msg
	return nil
}
