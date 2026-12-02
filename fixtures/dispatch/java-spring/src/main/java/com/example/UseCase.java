package com.example;

public interface UseCase<I, O> {
    O execute(I input);
}
