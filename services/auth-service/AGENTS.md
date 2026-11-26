# Auth service

Work from `services/auth-service/` with JDK 21 and Maven. The Spring Boot entry point is `AuthServiceApplication`. Request authentication lives in `security/`, and account operations in `service/`, under `src/main/java/com/ridersync/auth/`.

- Derive the actor and role from the verified JWT. Keep the internal service token separate from rider credentials. Exercise expired sessions and a second account when changing access to private profile, garage or safety-contact data.
- For registration and recovery, preserve challenge expiry, attempt accounting and transaction boundaries. Keep notification outbox writes in the same transaction as the account change they describe. Use synthetic addresses and avoid logging codes, verification links or tokens.
- Put schema changes in the next Flyway migration under `src/main/resources/db/migration/`. Compare `application.yml` and `application-render.yml` when changing database, Redis, Kafka or email settings.

Run `mvn -B -Dtest=JwtIdentityTest,InternalServiceFilterTest test` for a focused identity check without Docker. For registration changes run `mvn -B -Dtest=RegistrationRecoveryIntegrationTest test`. Its test infrastructure starts PostgreSQL, Redis and Kafka containers. Use `mvn -B verify` for the module suite.
