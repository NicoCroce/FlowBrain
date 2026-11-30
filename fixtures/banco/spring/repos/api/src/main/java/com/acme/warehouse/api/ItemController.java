package com.acme.warehouse.api;

import com.acme.warehouse.application.ItemService;
import com.acme.warehouse.application.StockService;
import com.acme.warehouse.domain.Item;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/items")
public class ItemController {
    private final ItemService items;
    private final StockService stock;

    public ItemController(ItemService items, StockService stock) {
        this.items = items;
        this.stock = stock;
    }

    @GetMapping("/{id}")
    public Item get(@PathVariable Long id) {
        return items.get(id);
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public Item create(@RequestBody Item item) {
        return items.create(item);
    }

    @PutMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public Item update(@PathVariable Long id, @RequestBody Item changes) {
        return items.update(id, changes);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable Long id) {
        items.delete(id);
    }

    @PostMapping("/{id}/adjustments")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public void adjust(@PathVariable Long id, @RequestParam int delta, @RequestParam String reason) {
        stock.adjust(id, delta, reason);
    }
}
