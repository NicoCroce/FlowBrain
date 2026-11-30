package com.example.users.application;

import com.example.users.domain.Notifier;
import com.example.users.domain.NotifierFactory;
import com.example.users.domain.User;
import com.example.users.domain.UserRepository;
import com.example.users.infrastructure.adapters.ExecuteUseCase;
import org.springframework.stereotype.Service;

@Service
public class UserService {
    private final UserRepository repository;
    private final Notifier notifier;
    private final CommandBus commandBus;
    private final NotifierFactory factory = new NotifierFactory();

    public UserService(UserRepository repository, Notifier notifier, CommandBus commandBus) {
        this.repository = repository;
        this.notifier = notifier;
        this.commandBus = commandBus;
    }

    public User get(Long id) {
        return new ExecuteUseCase().run(() -> repository.findById(id));
    }

    public User create(String email) {
        User existing;
        try {
            existing = this.repository.findByEmail(email);
        } catch (IllegalStateException e) {
            existing = repository.save(new User(null, email));
        }
        notifier.notify(existing);
        commandBus.dispatch(new CreateUserCommand(email));
        var other = factory.create();
        other.notify(existing);
        return existing;
    }
}
