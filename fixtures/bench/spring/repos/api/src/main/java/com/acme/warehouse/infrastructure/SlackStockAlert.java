package com.acme.warehouse.infrastructure;

import com.acme.warehouse.domain.StockAlert;
import org.springframework.stereotype.Component;

@Component
public class SlackStockAlert implements StockAlert {
    @Override
    public void send(Long itemId, String message) {
        System.out.println("#stock-alerts: item " + itemId + ": " + message);
    }
}
