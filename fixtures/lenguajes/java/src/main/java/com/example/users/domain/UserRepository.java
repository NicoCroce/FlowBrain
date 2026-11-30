package com.example.users.domain;

public interface UserRepository {
    User findById(Long id);

    User findByEmail(String email);

    User save(User user);
}
