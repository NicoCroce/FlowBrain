package com.shop;

import org.springframework.stereotype.Service;

@Service
public class AuthService {
    private final AuthRepository repository;

    public AuthService(AuthRepository repository) { this.repository = repository; }

    public void restorePassword(String mail) {
        repository.restorePassword(mail);
    }
}
