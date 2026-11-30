package com.example.users.api;

import com.example.users.application.UserService;
import com.example.users.domain.User;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/users")
public class UserController {
    private final UserService service;

    public UserController(UserService service) {
        this.service = service;
    }

    @GetMapping("/{id}")
    public User get(@PathVariable Long id) {
        return service.get(id);
    }

    @PostMapping
    @PreAuthorize("hasRole('ADMIN')")
    public User create(@RequestBody String email) {
        return service.create(email);
    }

    @RequestMapping(value = "/legacy", method = RequestMethod.GET)
    public User legacy() {
        return UserMapper.empty();
    }
}
