package com.example.users.application

class CommandBus {
    private val handler = CreateUserHandler()

    fun dispatch(command: Any): Any = handler.handle(command as CreateUserCommand)
}
