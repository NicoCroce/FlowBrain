package com.example.users.workers

import com.example.users.domain.User
import com.example.users.infrastructure.EmailNotifier
import org.springframework.amqp.rabbit.annotation.RabbitListener
import org.springframework.stereotype.Component

@Component
class WelcomeEmailWorker {
    @RabbitListener(queues = ["emails"])
    fun onMessage(user: User) {
        val notifier = EmailNotifier()
        notifier.notify(user)
    }
}
