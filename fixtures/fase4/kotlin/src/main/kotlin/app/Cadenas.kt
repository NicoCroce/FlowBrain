package app

class Cadenas(private val repo: PedidoRepo, private val notificador: Notificador) {
    fun variantes(id: Long?): String? {
        val a = id
            ?.let { repo.buscar(it) }
            ?.also { notificador.avisar(it) }
        // comentario en el medio
        repo
            // otro comentario
            .guardar("x")
        val b = listOf(1L, 2L)
            .map { repo.buscar(it) }
            .filter { it.isNotEmpty() }
        return a ?: b.firstOrNull()?.let {
            repo
                .guardar(it)
        }
    }
}
