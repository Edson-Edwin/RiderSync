CREATE TABLE rides_schema.club_ride_polls (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    club_id uuid NOT NULL REFERENCES rides_schema.clubs ON DELETE CASCADE,
    created_by uuid,
    request_id uuid NOT NULL,
    title varchar(80) NOT NULL,
    deadline timestamptz NOT NULL,
    departures jsonb NOT NULL CHECK (jsonb_array_length(departures) BETWEEN 2 AND 4),
    routes jsonb NOT NULL CHECK (jsonb_array_length(routes) BETWEEN 2 AND 4),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    confirmed_at timestamptz,
    confirmed_ride_id uuid UNIQUE REFERENCES rides_schema.rides ON DELETE SET NULL,
    chosen_departure integer,
    chosen_route integer,
    UNIQUE (club_id, id),
    UNIQUE (club_id, created_by, request_id),
    FOREIGN KEY (club_id, created_by) REFERENCES rides_schema.club_members ON DELETE SET NULL (created_by),
    CHECK ((confirmed_at IS NULL AND chosen_departure IS NULL AND chosen_route IS NULL AND confirmed_ride_id IS NULL)
        OR (confirmed_at IS NOT NULL AND chosen_departure IS NOT NULL AND chosen_route IS NOT NULL
            AND chosen_departure BETWEEN 0 AND jsonb_array_length(departures) - 1
            AND chosen_route BETWEEN 0 AND jsonb_array_length(routes) - 1))
);

CREATE INDEX club_ride_polls_by_club ON rides_schema.club_ride_polls (club_id, created_at DESC, id DESC);

CREATE TABLE rides_schema.club_ride_poll_responses (
    club_id uuid NOT NULL,
    poll_id uuid NOT NULL,
    user_id uuid NOT NULL,
    decision text NOT NULL CHECK (decision IN ('VOTE', 'ABSTAIN', 'UNAVAILABLE')),
    available_departures jsonb NOT NULL CHECK (jsonb_array_length(available_departures) <= 4),
    route_choice integer CHECK (route_choice BETWEEN 0 AND 3),
    PRIMARY KEY (poll_id, user_id),
    FOREIGN KEY (club_id, poll_id) REFERENCES rides_schema.club_ride_polls (club_id, id) ON DELETE CASCADE,
    FOREIGN KEY (club_id, user_id) REFERENCES rides_schema.club_members ON DELETE CASCADE,
    CHECK ((decision = 'VOTE' AND jsonb_array_length(available_departures) > 0)
        OR (decision <> 'VOTE' AND jsonb_array_length(available_departures) = 0 AND route_choice IS NULL))
);

CREATE INDEX club_ride_poll_responses_by_member ON rides_schema.club_ride_poll_responses (club_id, user_id);
