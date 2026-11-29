class Pagos(private val repo: Repositorio, private val errores: AdaptadorDeErrores) {
    fun cobrar(monto: Int): Int {
        return try {
            repo.guardar(monto)
        } catch (e: IllegalStateException) {
            repo.revertir(monto)
            throw errores.adaptar(e)
        }
    }

    fun avisar(monto: Int) {
        runCatching { repo.guardar(monto) }.onFailure {
            errores.registrar(it)
        }
    }
}
