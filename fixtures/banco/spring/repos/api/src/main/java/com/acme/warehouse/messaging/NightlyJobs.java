package com.acme.warehouse.messaging;

import com.acme.warehouse.application.StockService;
import com.acme.warehouse.domain.Item;
import com.acme.warehouse.domain.StockAlert;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
public class NightlyJobs {
    private final StockService stock;
    private final StockAlert alert;

    public NightlyJobs(StockService stock, StockAlert alert) {
        this.stock = stock;
        this.alert = alert;
    }

    @Scheduled(cron = "0 0 3 * * *")
    public void checkLowStock() {
        for (Item item : stock.lowStock(5)) {
            alert.send(item.getId(), "low stock: " + item.getSku());
        }
    }
}
