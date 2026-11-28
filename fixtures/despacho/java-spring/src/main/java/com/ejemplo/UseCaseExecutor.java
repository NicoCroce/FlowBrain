package com.ejemplo;

import org.springframework.stereotype.Component;

@Component
public class UseCaseExecutor {
    public <I, O> O run(UseCase<I, O> useCase, I input) {
        try {
            return useCase.execute(input);
        } catch (RuntimeException e) {
            throw new IllegalStateException(e);
        }
    }
}
