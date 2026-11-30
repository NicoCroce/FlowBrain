package com.example.users.infrastructure;

import com.example.users.domain.Notifier;
import com.example.users.domain.User;
import org.springframework.stereotype.Component;

@Component
public class EmailNotifier implements Notifier {
    @Override
    public void notify(User user) {
    }
}
