ALTER TABLE auth_schema.outbox_events 
ADD COLUMN IF NOT EXISTS error_count INT DEFAULT 0,
ADD COLUMN IF NOT EXISTS last_error TEXT;

ALTER TABLE auth_schema.refresh_tokens
ADD COLUMN IF NOT EXISTS ip_address VARCHAR(255),
ADD COLUMN IF NOT EXISTS user_agent TEXT;
