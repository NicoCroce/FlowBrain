package com.example.users.application;

public class CommandBus {
    private final CreateUserHandler handler = new CreateUserHandler();

    public Object dispatch(Object command) {
        return handler.handle((CreateUserCommand) command);
    }
}
