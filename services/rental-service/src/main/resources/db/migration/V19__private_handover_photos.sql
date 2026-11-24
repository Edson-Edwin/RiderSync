CREATE TABLE rental_schema.handover_photos (
    id uuid PRIMARY KEY,
    booking_id uuid NOT NULL REFERENCES rental_schema.bookings(id) ON DELETE CASCADE,
    stage text NOT NULL CHECK (stage IN ('PICKUP','RETURN')),
    uploader_id uuid NOT NULL,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg','image/png')),
    image_bytes bytea NOT NULL CHECK (octet_length(image_bytes) BETWEEN 1 AND 1048576),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    first_revision integer,
    next_retention_check timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '24 hours')
);
CREATE INDEX handover_photos_by_stage ON rental_schema.handover_photos(booking_id,stage,created_at);
CREATE INDEX handover_photos_due ON rental_schema.handover_photos(next_retention_check,id);

-- Called from the immutable revision transaction, after it has locked the booking.
-- Unsubmitted drafts belong to their uploader. Both parties may carry an already
-- shared photo into a later revision for that same booking and stage.
CREATE FUNCTION rental_schema.bind_handover_photos(p_booking uuid,p_stage text,p_revision integer,p_actor uuid,p_photos uuid[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE found_count integer;
BEGIN
    IF cardinality(p_photos)>4 OR cardinality(p_photos) IS DISTINCT FROM
        (SELECT count(DISTINCT item)::int FROM unnest(p_photos) AS item) THEN
        RAISE EXCEPTION 'Choose at most four different photos.' USING ERRCODE='22023';
    END IF;
    IF rental_schema.handover_evidence_expires(p_booking)<=clock_timestamp() THEN
        RAISE EXCEPTION 'The evidence retention period has ended.' USING ERRCODE='22023';
    END IF;
    IF NOT EXISTS(SELECT FROM rental_schema.handover_revisions
        WHERE booking_id=p_booking AND stage=p_stage AND revision=p_revision AND photo_ids=p_photos) THEN
        RAISE EXCEPTION 'A matching checklist revision is required.' USING ERRCODE='22023';
    END IF;
    SELECT count(*) INTO found_count FROM rental_schema.handover_photos
        WHERE booking_id=p_booking AND stage=p_stage AND id=ANY(p_photos)
        AND (first_revision IS NOT NULL OR (uploader_id=p_actor AND created_at>clock_timestamp()-interval '24 hours'));
    IF found_count<>cardinality(p_photos) THEN
        RAISE EXCEPTION 'One or more photos are unavailable for this revision.' USING ERRCODE='22023';
    END IF;
    UPDATE rental_schema.handover_photos SET first_revision=p_revision
        WHERE booking_id=p_booking AND stage=p_stage AND first_revision IS NULL AND id=ANY(p_photos);
END $$;

-- Expired images are denied immediately by the read queries. Sweep bounded batches to
-- reclaim the private bytes. Re-read the deadline after taking the same booking lock
-- as dispute opening/resolution so an open case is not erased by a concurrent sweep.
CREATE FUNCTION rental_schema.purge_handover_photos() RETURNS integer LANGUAGE plpgsql AS $$
DECLARE item record; deadline timestamptz; affected integer; removed integer:=0;
BEGIN
    FOR item IN SELECT p.id,p.booking_id FROM rental_schema.handover_photos p
            JOIN rental_schema.bookings b ON b.id=p.booking_id WHERE p.next_retention_check<=clock_timestamp()
            ORDER BY p.next_retention_check,p.id LIMIT 64 FOR UPDATE OF b SKIP LOCKED
    LOOP
        deadline:=rental_schema.handover_evidence_expires(item.booking_id);
        DELETE FROM rental_schema.handover_photos WHERE id=item.id AND
            (deadline<=clock_timestamp() OR (first_revision IS NULL AND created_at<=clock_timestamp()-interval '24 hours'));
        GET DIAGNOSTICS affected=ROW_COUNT;
        removed:=removed+affected;
        IF affected=0 THEN
            UPDATE rental_schema.handover_photos SET next_retention_check=least(clock_timestamp()+interval '12 hours',
                deadline, CASE WHEN first_revision IS NULL THEN created_at+interval '24 hours' END)
                WHERE id=item.id;
        END IF;
    END LOOP;
    RETURN removed;
END $$;

-- Wake the physical purge promptly when a return or resolution gives an earlier deadline.
CREATE FUNCTION rental_schema.update_handover_photo_deadlines() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE rental_schema.handover_photos
        SET next_retention_check=least(next_retention_check,NEW.expires_at,NEW.erased_at)
        WHERE booking_id=NEW.booking_id AND next_retention_check>least(NEW.expires_at,NEW.erased_at);
    RETURN NULL;
END $$;
CREATE TRIGGER handover_photo_deadline AFTER INSERT OR UPDATE OF expires_at,erased_at
    ON rental_schema.handover_evidence_windows FOR EACH ROW
    EXECUTE FUNCTION rental_schema.update_handover_photo_deadlines();
