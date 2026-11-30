package com.example.users.application

import com.example.users.domain.Notifier
import com.example.users.domain.NotifierFactory
import com.example.users.domain.User
import com.example.users.domain.UserRepository
import com.example.users.infrastructure.adapters.ExecuteUseCase
import org.springframework.stereotype.Service

@Service
class UserService(
    private val repository: UserRepository,
    private val notifier: Notifier,
    private val commandBus: CommandBus,
) {
    private val factory = NotifierFactory()
    private val useCase: ExecuteUseCase = ExecuteUseCase()

    fun get(id: Long): User = useCase.run { repository.findById(id) }

    fun create(email: String): User {
        val existing = try {
            repository.findByEmail(email)
        } catch (e: IllegalStateException) {
            this.repository.save(User(null, email))
        }
        notifier.notify(existing)
        commandBus.dispatch(CreateUserCommand(email))
        val other = factory.create()
        other.notify(existing)
        runCatching { repository.findById(1L) }.onFailure { repository.save(existing) }
        return existing
    }
}
