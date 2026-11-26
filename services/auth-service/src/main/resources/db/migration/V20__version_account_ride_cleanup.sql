-- Replay receipts created before ride-owned records were erased explicitly. Each receipt
-- is rechecked once, independently of which tables still reference the deleted user.
ALTER TABLE auth_schema.account_deletions ADD COLUMN ride_cleanup_version smallint NOT NULL DEFAULT 0;
CREATE INDEX account_deletions_legacy_ride_cleanup ON auth_schema.account_deletions(completed_at,user_id)
    WHERE ride_cleanup_version=0;
