package com.acme.warehouse.infrastructure;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class MovementJdbcRepository extends AuditedJdbcRepository {
    public MovementJdbcRepository(JdbcTemplate jdbc) {
        super(jdbc);
    }

    public void insert(Long itemId, int delta, String reason) {
        jdbc.update("INSERT INTO stock_movements (item_id, delta, reason) VALUES (?, ?, ?)", itemId, delta, reason);
    }

    public int sumDeltas(Long itemId) {
        Integer total = jdbc.queryForObject(
                "SELECT COALESCE(SUM(delta), 0) FROM stock_movements WHERE item_id = ?", Integer.class, itemId);
        return total == null ? 0 : total;
    }

    // Redefine el archive de la base: marca los movimientos, no la auditoría.
    @Override
    public void archive(Long itemId) {
        jdbc.update("UPDATE stock_movements SET archived = true WHERE item_id = ?", itemId);
    }
}
