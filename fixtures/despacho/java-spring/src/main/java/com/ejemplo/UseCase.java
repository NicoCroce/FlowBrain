package com.ejemplo;

public interface UseCase<I, O> {
    O execute(I input);
}
