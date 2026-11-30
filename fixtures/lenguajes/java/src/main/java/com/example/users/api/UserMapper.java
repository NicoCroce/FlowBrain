package com.example.users.api;

import com.example.users.domain.User;

public final class UserMapper {
    public static User empty() {
        return new User(0L, "");
    }
}
