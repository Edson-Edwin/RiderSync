-- The rider's messaging app can report submission, cancellation or failure.
-- Delivery has no provider receipt. Older clients still use the status column.
ALTER TABLE auth_schema.sos_recipients
    ADD COLUMN composer_outcome text CHECK (composer_outcome IN ('SUBMITTED','CANCELLED','FAILED'));
