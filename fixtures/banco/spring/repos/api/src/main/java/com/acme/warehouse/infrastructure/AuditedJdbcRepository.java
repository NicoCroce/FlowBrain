package com.acme.warehouse.infrastructure;

import org.springframework.jdbc.core.JdbcTemplate;

public abstract class AuditedJdbcRepository {
    protected final JdbcTemplate jdbc;

    protected AuditedJdbcRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public void recordAudit(Long entityId, String action) {
        jdbc.update("INSERT INTO audit_entries (entity_id, action) VALUES (?, ?)", entityId, action);
    }

    public void archive(Long entityId) {
        jdbc.update("UPDATE audit_entries SET archived = true WHERE entity_id = ?", entityId);
    }
}
