package com.ejemplo;

import org.springframework.web.bind.annotation.*;

@RestController
public class OrdersController {
    private final UseCaseExecutor executor;
    private final CreateOrder createOrder;
    private final CloseSession closeSession;

    public OrdersController(UseCaseExecutor executor, CreateOrder createOrder, CloseSession closeSession) {
        this.executor = executor;
        this.createOrder = createOrder;
        this.closeSession = closeSession;
    }

    @PostMapping("/orders")
    public void create(@RequestBody String id) {
        executor.run(createOrder, id);
    }

    @DeleteMapping("/sessions/{id}")
    public void close(@PathVariable String id) {
        executor.run(closeSession, id);
    }
}
