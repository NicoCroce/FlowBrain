package com.acme.warehouse.infrastructure;

import com.acme.warehouse.domain.StockAlert;
import org.springframework.context.annotation.Primary;
import org.springframework.stereotype.Component;

@Component
@Primary
public class EmailStockAlert implements StockAlert {
    @Override
    public void send(Long itemId, String message) {
        System.out.println("mail to warehouse@example.com: item " + itemId + ": " + message);
    }
}
