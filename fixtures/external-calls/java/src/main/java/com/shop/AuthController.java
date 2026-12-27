package com.shop;

import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/auth")
public class AuthController {
    private final AuthService service;

    public AuthController(AuthService service) { this.service = service; }

    @PostMapping("/restore")
    public void restore(@RequestParam String mail) {
        service.restorePassword(mail);
    }

    @PostMapping("/logout")
    public String logout() {
        return "bye";
    }

    @GetMapping("/version")
    public String version() {
        return System.getenv("APP_VERSION");
    }

    @GetMapping("/metric")
    public long metric() {
        return Metrics.count();
    }
}
