package app

class Chains(private val repo: OrderRepo, private val notifier: Notifier) {
    fun variants(id: Long?): String? {
        val a = id
            ?.let { repo.find(it) }
            ?.also { notifier.notify(it) }
        // comentario en el medio
        repo
            // otro comentario
            .save("x")
        val b = listOf(1L, 2L)
            .map { repo.find(it) }
            .filter { it.isNotEmpty() }
        return a ?: b.firstOrNull()?.let {
            repo
                .save(it)
        }
    }
}
