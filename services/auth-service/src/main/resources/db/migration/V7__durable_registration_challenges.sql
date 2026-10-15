ALTER TABLE auth_schema.otp_tokens ADD COLUMN pending_registration TEXT;
ALTER TABLE auth_schema.otp_tokens ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;

-- Earlier versions permitted concurrent registrations to create multiple codes.
-- Preserve the newest challenge; older codes were already superseded logically.
DELETE FROM auth_schema.otp_tokens WHERE id IN (
    SELECT id FROM (
        SELECT id, row_number() OVER (
            PARTITION BY email ORDER BY created_at DESC NULLS LAST, id DESC
        ) AS position FROM auth_schema.otp_tokens
    ) ranked WHERE position > 1
);
CREATE UNIQUE INDEX otp_tokens_email_unique ON auth_schema.otp_tokens(email);
