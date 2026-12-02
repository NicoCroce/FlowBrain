package com.example.users.infrastructure.adapters

class ExecuteUseCase {
    fun <T> run(action: () -> T): T = action()
}
