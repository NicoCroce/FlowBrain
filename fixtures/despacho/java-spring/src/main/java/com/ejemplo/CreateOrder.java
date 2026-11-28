package com.ejemplo;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class CreateOrder implements UseCase<String, Void> {
    private final JdbcTemplate jdbc;

    public CreateOrder(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Void execute(String id) {
        jdbc.update("INSERT INTO orders (id) VALUES (?)", id);
        return null;
    }
}
