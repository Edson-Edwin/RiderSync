ALTER TABLE rental_schema.bookings
    DROP CONSTRAINT bookings_idempotency_key_key,
    ADD CONSTRAINT uq_bookings_renter_key UNIQUE (renter_user_id, idempotency_key);
