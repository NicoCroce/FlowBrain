package com.example.users.application;

public class CreateUserHandler {
    public String handle(CreateUserCommand command) {
        return command.email();
    }
}
