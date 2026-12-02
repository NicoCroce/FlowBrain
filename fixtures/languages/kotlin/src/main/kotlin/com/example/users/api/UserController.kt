package com.example.users.api

import com.example.users.application.UserService
import com.example.users.domain.User
import org.springframework.security.access.prepost.PreAuthorize
import org.springframework.web.bind.annotation.*

@RestController
@RequestMapping("/users")
class UserController(private val service: UserService) {

    @GetMapping("/{id}")
    fun get(@PathVariable id: Long): User = service.get(id)

    @PostMapping
    @PreAuthorize("hasRole('ADMIN')")
    fun create(@RequestBody email: String): User {
        return service.create(email = email)
    }

    @RequestMapping(value = ["/legacy"], method = [RequestMethod.GET])
    fun legacy(): User = UserMapper.empty()
}
