package com.acme.warehouse.messaging;

import com.acme.warehouse.application.StockService;
import java.util.Map;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
public class StockAdjustmentListener {
    private final StockService stock;

    public StockAdjustmentListener(StockService stock) {
        this.stock = stock;
    }

    @RabbitListener(queues = "stock-adjustments")
    public void onAdjustment(Map<String, Object> message) {
        long itemId = ((Number) message.get("itemId")).longValue();
        int delta = ((Number) message.get("delta")).intValue();
        stock.adjust(itemId, delta, "scanner");
    }
}
