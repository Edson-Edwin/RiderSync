ALTER TABLE rental_schema.agencies ADD COLUMN verification_status varchar(20) NOT NULL DEFAULT 'PENDING' CHECK(verification_status IN ('PENDING','VERIFIED','REJECTED'));
ALTER TABLE rental_schema.agencies ADD COLUMN verification_note varchar(2000) NOT NULL DEFAULT '';
ALTER TABLE rental_schema.agencies ADD COLUMN verified_at timestamptz;
CREATE TABLE rental_schema.agency_review_audit(id uuid PRIMARY KEY,agency_id uuid NOT NULL,actor_id uuid NOT NULL,status varchar(20) NOT NULL,note varchar(2000) NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
