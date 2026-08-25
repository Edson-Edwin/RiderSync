-- Keep older application replicas and direct writers from publishing an
-- unbookable bike during rollout. Numeric columns already store whole paise.
CREATE FUNCTION rental_schema.listing_is_publishable(b rental_schema.rental_listings)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT b.has_rental_permission
        -- Unicode White_Space, also used by the publication form and API.
        AND btrim(COALESCE(b.make, ''), ws) <> '' AND btrim(COALESCE(b.model, ''), ws) <> ''
        AND b.year IS NOT NULL AND b.year BETWEEN 1885 AND EXTRACT(YEAR FROM now() AT TIME ZONE 'UTC') + 1
        AND (b.displacement_cc IS NULL OR b.displacement_cc BETWEEN 1 AND 10000)
        AND b.location IS NOT NULL AND NOT ST_IsEmpty(b.location::geometry)
        AND ST_X(b.location::geometry) BETWEEN -180 AND 180 AND ST_Y(b.location::geometry) BETWEEN -90 AND 90
        AND COALESCE(b.hourly_price, b.daily_price, b.monthly_price) IS NOT NULL
        AND (b.hourly_price IS NULL OR b.hourly_price BETWEEN 0.01 AND 99999999.99)
        AND (b.daily_price IS NULL OR b.daily_price BETWEEN 0.01 AND 99999999.99)
        AND (b.monthly_price IS NULL OR b.monthly_price BETWEEN 0.01 AND 99999999.99)
    FROM (VALUES (U&'\0009\000A\000B\000C\000D\0020\0085\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000')) AS spaces(ws);
$$;

ALTER TABLE rental_schema.rental_listings ADD CONSTRAINT publishable_active_listing
    CHECK (status <> 'ACTIVE' OR rental_schema.listing_is_publishable(rental_listings) IS TRUE) NOT VALID;

-- Archive invalid inventory, including legacy rows whose owners were removed.
-- The transaction-local account-cleanup setting allows this status-only change
-- under the shared database's account deletion guard.
DO $$
DECLARE owner_id uuid;
BEGIN
    FOR owner_id IN SELECT DISTINCT owner_user_id FROM rental_schema.rental_listings b
        WHERE b.status = 'ACTIVE' AND rental_schema.listing_is_publishable(b) IS NOT TRUE LOOP
        PERFORM set_config('ridersync.account_cleanup', owner_id::text, true);
        UPDATE rental_schema.rental_listings b SET status='INACTIVE', updated_at=now()
        WHERE b.owner_user_id=owner_id AND b.status='ACTIVE' AND rental_schema.listing_is_publishable(b) IS NOT TRUE;
    END LOOP;
END $$;

ALTER TABLE rental_schema.rental_listings VALIDATE CONSTRAINT publishable_active_listing;
