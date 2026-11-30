package com.acme.warehouse.application;

public final class ItemCreatedEvent {
    private final Long itemId;
    private final String sku;

    public ItemCreatedEvent(Long itemId, String sku) {
        this.itemId = itemId;
        this.sku = sku;
    }

    public Long getItemId() {
        return itemId;
    }

    public String getSku() {
        return sku;
    }
}
