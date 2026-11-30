package app

class PedidoRepo {
    fun buscar(id: Long): String = "p$id"
    fun guardar(p: String): String = p
}

class Notificador {
    fun avisar(texto: String) = println(texto)
}

class PedidoService(private val repo: PedidoRepo, private val notificador: Notificador) {
    fun confirmar(id: Long): String {
        val p = repo
            .buscar(id)
            .uppercase()
        repo
            .guardar(p)
        notificador.avisar(
            "confirmado $p"
        )
        return p
    }
}
