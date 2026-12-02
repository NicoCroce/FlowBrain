package com.shop;

import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/orders")
@PreAuthorize("isAuthenticated()")
public class OrdersController {

    @GetMapping
    public String list() {
        return "[]";
    }

    @PostMapping
    @Transactional
    @PreAuthorize("hasRole('ADMIN')")
    public String create(@Valid @RequestBody OrderDto dto) {
        return "ok";
    }
}
