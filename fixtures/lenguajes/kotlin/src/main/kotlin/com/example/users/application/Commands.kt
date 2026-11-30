package com.example.users.application

data class CreateUserCommand(val email: String)

class CreateUserHandler {
    fun handle(command: CreateUserCommand): String {
        return command.email
    }
}
