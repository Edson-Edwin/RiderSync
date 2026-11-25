CREATE TABLE rides_schema.club_routes (
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    id uuid NOT NULL,
    source_ride_id uuid REFERENCES rides_schema.rides(id) ON DELETE SET NULL,
    name varchar(120) NOT NULL,
    template jsonb NOT NULL CHECK (jsonb_typeof(template)='object'),
    notes jsonb NOT NULL CHECK (jsonb_typeof(notes)='array'),
    revision bigint NOT NULL DEFAULT 1 CHECK (revision>0),
    PRIMARY KEY(club_id,id)
);
CREATE INDEX club_route_names ON rides_schema.club_routes(club_id,lower(name),id);
