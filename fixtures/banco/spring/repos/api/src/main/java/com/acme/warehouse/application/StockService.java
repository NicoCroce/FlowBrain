package com.acme.warehouse.application;

import com.acme.warehouse.domain.Item;
import com.acme.warehouse.domain.StockAlert;
import com.acme.warehouse.infrastructure.ItemRepository;
import com.acme.warehouse.infrastructure.MovementJdbcRepository;
import java.util.List;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.stereotype.Service;

@Service
public class StockService {
    private final ItemRepository items;
    private final MovementJdbcRepository movements;
    private final StockAlert alert;

    public StockService(ItemRepository items, MovementJdbcRepository movements,
                        @Qualifier("slackStockAlert") StockAlert alert) {
        this.items = items;
        this.movements = movements;
        this.alert = alert;
    }

    public void adjust(Long itemId, int delta, String reason) {
        Item item = items.findById(itemId).orElseThrow();
        int next = item.getQuantity() + delta;
        if (next < 0) {
            alert.send(itemId, "rejected adjustment of " + delta);
            return;
        }
        item.setQuantity(next);
        items.save(item);
        movements.insert(itemId, delta, reason);
    }

    public List<Item> lowStock(int threshold) {
        return items.findLowStock(threshold);
    }

    // Nadie lo llama: quedó de cuando el stock se recalculaba sumando los movimientos.
    public int rebuildQuantity(Long itemId) {
        return movements.sumDeltas(itemId);
    }
}
