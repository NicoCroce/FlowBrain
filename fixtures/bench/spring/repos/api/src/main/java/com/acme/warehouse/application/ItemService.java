package com.acme.warehouse.application;

import com.acme.warehouse.domain.Item;
import com.acme.warehouse.infrastructure.ItemRepository;
import com.acme.warehouse.infrastructure.MovementJdbcRepository;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

@Service
public class ItemService {
    private final ItemRepository items;
    private final MovementJdbcRepository movements;
    private final ApplicationEventPublisher events;

    public ItemService(ItemRepository items, MovementJdbcRepository movements, ApplicationEventPublisher events) {
        this.items = items;
        this.movements = movements;
        this.events = events;
    }

    public Item get(Long id) {
        return items.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND));
    }

    // Alta idempotente por SKU: si el SKU ya existe, devuelve el artículo que está.
    public Item create(Item item) {
        Item saved;
        try {
            saved = items.save(item);
        } catch (DataIntegrityViolationException e) {
            return items.findBySku(item.getSku()).orElseThrow(() -> e);
        }
        movements.insert(saved.getId(), saved.getQuantity(), "initial");
        events.publishEvent(new ItemCreatedEvent(saved.getId(), saved.getSku()));
        return saved;
    }

    public Item update(Long id, Item changes) {
        Item item = get(id);
        item.setName(changes.getName());
        item.setUnitPrice(changes.getUnitPrice());
        return items.save(item);
    }

    public void delete(Long id) {
        items.deleteById(id);
        movements.archive(id);
    }
}
