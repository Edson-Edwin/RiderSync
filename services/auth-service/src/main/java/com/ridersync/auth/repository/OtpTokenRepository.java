package com.ridersync.auth.repository;

import com.ridersync.auth.domain.OtpToken;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.UUID;

@Repository
public interface OtpTokenRepository extends JpaRepository<OtpToken, UUID> {
    // Also locks emails with no row yet, preventing concurrent first registrations.
    @org.springframework.data.jpa.repository.Query(value = "SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(:email, 0))", nativeQuery = true)
    Integer lockEmail(@org.springframework.data.repository.query.Param("email") String email);
    Optional<OtpToken> findByEmail(String email);
    void deleteByEmail(String email);
}
