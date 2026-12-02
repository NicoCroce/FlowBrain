class Payments(private val repo: Repository, private val errors: ErrorsAdapter) {
    fun charge(amount: Int): Int {
        return try {
            repo.save(amount)
        } catch (e: IllegalStateException) {
            repo.revert(amount)
            throw errors.adapt(e)
        }
    }

    fun notify(amount: Int) {
        runCatching { repo.save(amount) }.onFailure {
            errors.register(it)
        }
    }
}
