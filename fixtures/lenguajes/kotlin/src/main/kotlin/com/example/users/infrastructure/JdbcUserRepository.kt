package com.example.users.infrastructure

import com.example.users.domain.User
import com.example.users.domain.UserRepository
import jakarta.persistence.EntityManager
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Repository

@Repository
class JdbcUserRepository(
    private val jdbcTemplate: JdbcTemplate,
    private val entityManager: EntityManager,
) : UserRepository {

    override fun findById(id: Long): User? =
        jdbcTemplate.query("SELECT id, email FROM users WHERE id = ?", { rs, _ -> User(rs.getLong("id"), rs.getString("email")) }, id)
            .firstOrNull()

    override fun findByEmail(email: String): User =
        entityManager.createQuery("SELECT u FROM User u WHERE u.email = :email", User::class.java)
            .setParameter("email", email)
            .singleResult

    override fun save(user: User): User {
        entityManager.persist(user)
        return user
    }
}
