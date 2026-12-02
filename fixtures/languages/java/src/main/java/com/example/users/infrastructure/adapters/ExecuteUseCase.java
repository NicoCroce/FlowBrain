package com.example.users.infrastructure.adapters;

import java.util.function.Supplier;

public class ExecuteUseCase {
    public <T> T run(Supplier<T> action) {
        return action.get();
    }
}
