package com.example.users.infrastructure

import com.example.users.domain.Notifier
import com.example.users.domain.User
import org.springframework.stereotype.Component

@Component
class EmailNotifier : Notifier {
    override fun notify(user: User) {}
}

class SmsNotifier : Notifier {
    override fun notify(user: User) {}
}
