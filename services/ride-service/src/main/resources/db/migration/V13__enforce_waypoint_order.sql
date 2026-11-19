-- Keep route edits out of the repair until both constraints are in place.
LOCK TABLE rides_schema.rides, rides_schema.waypoints IN SHARE ROW EXCLUSIVE MODE;

WITH ranked AS (
    SELECT id, (row_number() OVER (
        PARTITION BY ride_id ORDER BY sequence_order, created_at NULLS LAST, id
    ) - 1)::integer AS position
    FROM rides_schema.waypoints
), repaired AS (
    UPDATE rides_schema.waypoints AS waypoint
    SET sequence_order = ranked.position
    FROM ranked
    WHERE waypoint.id = ranked.id AND waypoint.sequence_order <> ranked.position
    RETURNING waypoint.ride_id
)
UPDATE rides_schema.rides
SET updated_at = clock_timestamp()
WHERE id IN (SELECT ride_id FROM repaired);

ALTER TABLE rides_schema.waypoints
    ADD CONSTRAINT waypoint_order_nonnegative CHECK (sequence_order >= 0),
    ADD CONSTRAINT waypoint_order_per_ride UNIQUE (ride_id, sequence_order)
        DEFERRABLE INITIALLY DEFERRED;
