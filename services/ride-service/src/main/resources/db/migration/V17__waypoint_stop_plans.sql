ALTER TABLE rides_schema.waypoints
    ADD COLUMN stop_kind varchar(12) CHECK (stop_kind IN ('FUEL', 'MEAL', 'REST')),
    ADD COLUMN dwell_minutes integer CHECK (dwell_minutes BETWEEN 0 AND 1440),
    ADD COLUMN stop_facilities varchar(200);
