CREATE TABLE auth_schema.sos_incidents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES auth_schema.users(id) ON DELETE CASCADE,
    request_id uuid NOT NULL,
    status text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CANCELLED','RESOLVED')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    expires_at timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '24 hours'),
    UNIQUE(user_id, request_id)
);
CREATE INDEX sos_latest ON auth_schema.sos_incidents(user_id, created_at DESC);
CREATE INDEX sos_expiry ON auth_schema.sos_incidents(expires_at);

-- Snapshot only the selected contacts. A retry must refer to the same recipients
-- even when an address book entry is subsequently edited or removed.
CREATE TABLE auth_schema.sos_recipients (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    incident_id uuid NOT NULL REFERENCES auth_schema.sos_incidents(id) ON DELETE CASCADE,
    contact_id uuid NOT NULL,
    name text NOT NULL,
    phone_number text NOT NULL,
    status text NOT NULL DEFAULT 'REQUESTED'
        CHECK (status IN ('REQUESTED','COMPOSER_OPENED','COMPOSER_FAILED','ACKNOWLEDGED')),
    UNIQUE(incident_id, contact_id)
);
