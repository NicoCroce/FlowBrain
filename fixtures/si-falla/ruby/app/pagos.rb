class Pagos
  def cobrar(monto)
    Repositorio.guardar(monto)
  rescue ArgumentError => e
    Repositorio.revertir(monto)
    raise Errores.adaptar(e)
  ensure
    Auditoria.registrar("fin")
  end
end
