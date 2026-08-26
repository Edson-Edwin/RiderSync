ALTER TABLE rental_schema.rental_listings
    ADD COLUMN document_review_required boolean NOT NULL DEFAULT false;

-- The old PATCH could turn any omitted declaration into false. Delivered
-- outbox entries are removed and carry no previous declaration values.
-- Preserve the evidence and ask each owner with an uncertain value to review.
DO $$
DECLARE owner_id uuid;
BEGIN
    FOR owner_id IN
        SELECT DISTINCT owner_user_id FROM rental_schema.rental_listings
        WHERE (has_rc AND has_permit AND has_insurance AND has_puc) IS NOT TRUE
    LOOP
        -- As in V10, include archived rows protected by the account write guard.
        PERFORM set_config('ridersync.account_cleanup', owner_id::text, true);
        UPDATE rental_schema.rental_listings
        SET document_review_required = true
        WHERE owner_user_id = owner_id
          AND (has_rc AND has_permit AND has_insurance AND has_puc) IS NOT TRUE;
    END LOOP;
END $$;
