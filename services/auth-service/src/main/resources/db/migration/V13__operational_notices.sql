CREATE TABLE auth_schema.notice_kinds (
    kind text PRIMARY KEY,
    object_type text NOT NULL CHECK (object_type IN ('ride','event','booking')),
    title text NOT NULL,
    UNIQUE(kind,object_type)
);
INSERT INTO auth_schema.notice_kinds VALUES
('RIDE_INVITED','ride','You have a ride invitation'),
('RIDE_CONFIRMED','ride','Your ride place is confirmed'),
('RIDE_WAITLISTED','ride','You are on the ride waitlist'),
('RIDE_PROMOTED','ride','A ride place opened for you'),
('RIDE_MEMBERSHIP_ENDED','ride','Your ride membership ended'),
('RIDE_CHANGED','ride','Your ride plan changed'),
('RIDE_CANCELLED','ride','Your ride was cancelled'),
('RIDE_STARTED','ride','Your ride has started'),
('EVENT_CONFIRMED','event','Your event registration is confirmed'),
('EVENT_WAITLISTED','event','You are on the event waitlist'),
('EVENT_PROMOTED','event','A place opened for you at the event'),
('EVENT_REGISTRATION_ENDED','event','Your event registration ended'),
('EVENT_CHANGED','event','Your event plan changed'),
('EVENT_CANCELLED','event','Your event was cancelled'),
('EVENT_ENDED','event','Your event ended'),
('BOOKING_REQUESTED','booking','A rental booking was requested'),
('BOOKING_CONFIRMED','booking','Your rental booking is confirmed'),
('BOOKING_CANCELLED','booking','Your rental booking was cancelled'),
('BOOKING_EXPIRED','booking','Your rental booking expired'),
('BOOKING_ACTIVE','booking','Your rental booking has started'),
('BOOKING_COMPLETED','booking','Your rental booking is complete'),
('RIDE_REMINDER','ride','Your ride departure is coming up'),
('EVENT_REMINDER','event','Your event is coming up'),
('BOOKING_REMINDER','booking','Your rental pickup is coming up');

CREATE TABLE auth_schema.notice_preferences (
    user_id uuid PRIMARY KEY REFERENCES auth_schema.users(id) ON DELETE CASCADE,
    operational_email boolean NOT NULL DEFAULT false,
    time_zone text NOT NULL DEFAULT 'Asia/Kolkata',
    reminder_minutes integer NOT NULL DEFAULT 0 CHECK (reminder_minutes IN (0,30,60,1440))
);
-- A permanent provider rejection applies to the specific verified address. Changing
-- the address gives subsequent notices a different key without erasing history.
CREATE TABLE auth_schema.notice_email_suppressions (
    recipient_id uuid NOT NULL REFERENCES auth_schema.users(id) ON DELETE CASCADE,
    recipient_hash text NOT NULL,
    PRIMARY KEY(recipient_id,recipient_hash)
);
CREATE TABLE auth_schema.operational_notices (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_id uuid NOT NULL,
    recipient_id uuid NOT NULL REFERENCES auth_schema.users(id) ON DELETE CASCADE,
    kind text NOT NULL,
    object_type text NOT NULL,
    object_id uuid NOT NULL,
    created_at timestamptz NOT NULL,
    scheduled_at timestamptz,
    email_status text NOT NULL CHECK (email_status IN ('IN_APP_ONLY','QUEUED','RETRYING','ACCEPTED','DELIVERED','BOUNCED','FAILED','UNCERTAIN','SUPPRESSED')),
    attempts integer NOT NULL DEFAULT 0,
    next_attempt timestamptz NOT NULL DEFAULT now(),
    first_attempt timestamptz,
    recipient_hash text,
    provider_id text,
    callback_at timestamptz,
    UNIQUE(recipient_id,source_id),
    FOREIGN KEY(kind,object_type) REFERENCES auth_schema.notice_kinds(kind,object_type)
);
CREATE INDEX operational_notice_history ON auth_schema.operational_notices(recipient_id,created_at DESC,id DESC);
CREATE INDEX operational_email_due ON auth_schema.operational_notices(next_attempt,id) WHERE email_status IN ('QUEUED','RETRYING');
CREATE UNIQUE INDEX operational_provider_id ON auth_schema.operational_notices(provider_id) WHERE provider_id IS NOT NULL;
CREATE UNIQUE INDEX operational_reminder_once ON auth_schema.operational_notices(recipient_id,object_type,object_id,scheduled_at)
    WHERE kind IN ('RIDE_REMINDER','EVENT_REMINDER','BOOKING_REMINDER');

-- Retain the latest source timestamp even when a schedule is cleared: a late
-- confirmation from another partition must not resurrect a cancelled reminder.
CREATE TABLE auth_schema.notice_schedules (
    recipient_id uuid NOT NULL REFERENCES auth_schema.users(id) ON DELETE CASCADE,
    object_type text NOT NULL,
    object_id uuid NOT NULL,
    source_id uuid NOT NULL,
    source_time timestamptz NOT NULL,
    scheduled_at timestamptz,
    PRIMARY KEY(recipient_id,object_type,object_id)
);
CREATE INDEX notice_reminders_due ON auth_schema.notice_schedules(scheduled_at) WHERE scheduled_at IS NOT NULL;

CREATE FUNCTION auth_schema.record_operational_notice(p_source uuid,p_recipient uuid,p_kind text,p_type text,p_object uuid,
        p_occurred timestamptz,p_scheduled timestamptz) RETURNS void LANGUAGE plpgsql AS $$
DECLARE email_enabled boolean;
BEGIN
    IF p_source IS NULL OR p_recipient IS NULL OR p_object IS NULL OR p_occurred IS NULL
        OR p_kind IN ('RIDE_REMINDER','EVENT_REMINDER','BOOKING_REMINDER')
        OR p_kind IS NULL OR p_type IS NULL OR p_type NOT IN ('ride','event','booking')
        OR (p_kind <> 'REMINDER_SEED' AND NOT EXISTS (SELECT FROM auth_schema.notice_kinds WHERE kind=p_kind AND object_type=p_type)) THEN
        RAISE EXCEPTION 'invalid operational notice' USING ERRCODE='22023';
    END IF;
    PERFORM 1 FROM auth_schema.users WHERE id=p_recipient AND is_active FOR KEY SHARE;
    IF NOT FOUND THEN RETURN; END IF;
    INSERT INTO auth_schema.notice_preferences(user_id) VALUES(p_recipient) ON CONFLICT DO NOTHING;
    SELECT operational_email INTO email_enabled FROM auth_schema.notice_preferences WHERE user_id=p_recipient FOR UPDATE;
    IF p_kind <> 'REMINDER_SEED' THEN
        INSERT INTO auth_schema.operational_notices(source_id,recipient_id,kind,object_type,object_id,created_at,scheduled_at,email_status)
        VALUES(p_source,p_recipient,p_kind,p_type,p_object,p_occurred,p_scheduled,CASE WHEN email_enabled THEN 'QUEUED' ELSE 'IN_APP_ONLY' END)
        ON CONFLICT (recipient_id,source_id) DO NOTHING;
        IF NOT FOUND THEN RETURN; END IF;
    END IF;
    INSERT INTO auth_schema.notice_schedules AS s(recipient_id,object_type,object_id,source_id,source_time,scheduled_at)
        VALUES(p_recipient,p_type,p_object,p_source,p_occurred,p_scheduled)
        ON CONFLICT (recipient_id,object_type,object_id) DO UPDATE SET source_id=excluded.source_id,
            source_time=excluded.source_time,scheduled_at=excluded.scheduled_at
        WHERE excluded.source_time>s.source_time OR
            (excluded.source_time=s.source_time AND
              ((excluded.scheduled_at IS NULL AND s.scheduled_at IS NOT NULL) OR
               ((excluded.scheduled_at IS NULL)=(s.scheduled_at IS NULL) AND excluded.source_id>s.source_id)));
    IF FOUND THEN
       UPDATE auth_schema.operational_notices SET email_status=CASE WHEN attempts=0 THEN 'IN_APP_ONLY' ELSE 'UNCERTAIN' END
        WHERE recipient_id=p_recipient AND object_type=p_type AND object_id=p_object
        AND kind IN ('RIDE_REMINDER','EVENT_REMINDER','BOOKING_REMINDER') AND scheduled_at IS DISTINCT FROM p_scheduled
        AND email_status IN ('QUEUED','RETRYING');
    END IF;
END $$;
