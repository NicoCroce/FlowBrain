package com.example;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

@Service
public class CloseSession implements UseCase<String, Void> {
    private final JdbcTemplate jdbc;

    public CloseSession(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Void execute(String id) {
        jdbc.update("DELETE FROM sessions WHERE id = ?", id);
        return null;
    }
}
