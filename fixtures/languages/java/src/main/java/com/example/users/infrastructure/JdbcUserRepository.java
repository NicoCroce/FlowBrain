package com.example.users.infrastructure;

import com.example.users.domain.User;
import com.example.users.domain.UserRepository;
import jakarta.persistence.EntityManager;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class JdbcUserRepository implements UserRepository {
    private final JdbcTemplate jdbcTemplate;
    private final EntityManager entityManager;

    public JdbcUserRepository(JdbcTemplate jdbcTemplate, EntityManager entityManager) {
        this.jdbcTemplate = jdbcTemplate;
        this.entityManager = entityManager;
    }

    @Override
    public User findById(Long id) {
        return jdbcTemplate.query("SELECT id, email FROM users WHERE id = ?", (rs, n) -> new User(rs.getLong("id"), rs.getString("email")), id)
            .stream()
            .findFirst()
            .orElse(null);
    }

    @Override
    public User findByEmail(String email) {
        return entityManager.createQuery("SELECT u FROM User u WHERE u.email = :email", User.class)
            .setParameter("email", email)
            .getSingleResult();
    }

    @Override
    public User save(User user) {
        entityManager.persist(user);
        return user;
    }
}
