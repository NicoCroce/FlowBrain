package com.acme.warehouse.domain;

public interface StockAlert {
    void send(Long itemId, String message);
}
