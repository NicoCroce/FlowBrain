package app

class OrderRepo {
    fun find(id: Long): String = "p$id"
    fun save(p: String): String = p
}

class Notifier {
    fun notify(text: String) = println(text)
}

class OrderService(private val repo: OrderRepo, private val notifier: Notifier) {
    fun confirm(id: Long): String {
        val p = repo
            .find(id)
            .uppercase()
        repo
            .save(p)
        notifier.notify(
            "confirmed $p"
        )
        return p
    }
}
