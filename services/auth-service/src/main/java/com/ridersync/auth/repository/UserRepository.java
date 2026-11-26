package com.ridersync.auth.repository;

import com.ridersync.auth.domain.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Optional;
import java.util.UUID;

@Repository
public interface UserRepository extends JpaRepository<User, UUID> {
    java.util.List<User> findAllBy(org.springframework.data.domain.Pageable page);
    java.util.List<User> findByIdGreaterThan(UUID after,org.springframework.data.domain.Pageable page);
    Optional<User> findByEmail(String email);
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("SELECT u FROM User u WHERE u.id = :id")
    Optional<User> findForUpdate(@org.springframework.data.repository.query.Param("id") UUID id);
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("SELECT u FROM User u WHERE u.email = :email")
    Optional<User> findByEmailForUpdate(@org.springframework.data.repository.query.Param("email") String email);
    boolean existsByEmail(String email);

    @org.springframework.data.jpa.repository.Query(value = "SELECT TO_CHAR(created_at, 'YYYY-MM-DD') as date, COUNT(id) as count " +
                   "FROM auth_schema.users " +
                   "WHERE created_at >= :startDate " +
                   "GROUP BY TO_CHAR(created_at, 'YYYY-MM-DD') " +
                   "ORDER BY date ASC", nativeQuery = true)
    java.util.List<com.ridersync.auth.dto.DailyCount> getUserGrowthStats(@org.springframework.data.repository.query.Param("startDate") java.time.ZonedDateTime startDate);
}
