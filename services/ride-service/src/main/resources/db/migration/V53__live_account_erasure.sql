-- Return only the rooms and identities affected by the account cascade.
-- Auth holds the account row FOR UPDATE, which also fences incoming FK references.
-- Use the same ride and membership lock order as Rides through transaction end.
CREATE FUNCTION rides_schema.lock_live_erasure_v1(account uuid)
RETURNS TABLE(room uuid, whole_room boolean, members uuid[])
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
    member uuid;
BEGIN
    FOR room, whole_room IN
        SELECT r.id, r.creator_id IS NOT DISTINCT FROM account
        FROM rides_schema.rides r
        WHERE r.creator_id=account OR r.id IN (
            SELECT p.ride_id FROM rides_schema.ride_participants p WHERE p.user_id=account
        )
        ORDER BY r.id FOR UPDATE OF r
    LOOP
        members := ARRAY[account];
        IF whole_room THEN
            members := ARRAY(
                SELECT account
                UNION
                SELECT p.user_id FROM rides_schema.ride_participants p
                    WHERE p.ride_id=room AND p.status='ACCEPTED'
                ORDER BY 1
            );
        END IF;
        FOREACH member IN ARRAY members LOOP
            PERFORM pg_advisory_xact_lock(hashtextextended('live-membership:' || room || ':' || member, 0));
        END LOOP;
        RETURN NEXT;
    END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION rides_schema.lock_live_erasure_v1(uuid) FROM PUBLIC;
