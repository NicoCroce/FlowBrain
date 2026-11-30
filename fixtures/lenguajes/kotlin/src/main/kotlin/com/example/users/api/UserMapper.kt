package com.example.users.api

import com.example.users.domain.User

object UserMapper {
    fun empty(): User = User(0L, "")
}
