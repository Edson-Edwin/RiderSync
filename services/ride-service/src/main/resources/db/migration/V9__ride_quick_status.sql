CREATE TABLE rides_schema.rider_statuses (
 ride_id uuid NOT NULL REFERENCES rides_schema.rides(id) ON DELETE CASCADE,
 user_id uuid NOT NULL,
 status varchar(20) NOT NULL CHECK (status IN ('READY','STOPPING','NEED_FUEL','NEED_HELP','RIDING')),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(ride_id,user_id)
);
