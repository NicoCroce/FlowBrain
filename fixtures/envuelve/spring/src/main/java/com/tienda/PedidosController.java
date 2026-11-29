package com.tienda;

import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/pedidos")
@PreAuthorize("isAuthenticated()")
public class PedidosController {

    @GetMapping
    public String listar() {
        return "[]";
    }

    @PostMapping
    @Transactional
    @PreAuthorize("hasRole('ADMIN')")
    public String crear(@Valid @RequestBody PedidoDto dto) {
        return "ok";
    }
}
