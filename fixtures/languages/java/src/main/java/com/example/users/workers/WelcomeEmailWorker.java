package com.example.users.workers;

import com.example.users.domain.User;
import com.example.users.infrastructure.EmailNotifier;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;

@Component
public class WelcomeEmailWorker {
    @RabbitListener(queues = "emails")
    public void onMessage(User user) {
        EmailNotifier notifier = new EmailNotifier();
        notifier.notify(user);
    }
}
