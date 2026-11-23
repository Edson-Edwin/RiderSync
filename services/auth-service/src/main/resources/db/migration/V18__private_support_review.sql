ALTER TABLE auth_schema.support_cases
    ADD COLUMN reference_type text CHECK (reference_type IN ('RIDE','MESSAGE','BOOKING')),
    ADD COLUMN reference_id text,
    ADD COLUMN reported_user_id uuid,
    ADD COLUMN reviewer_id uuid REFERENCES auth_schema.users ON DELETE SET NULL,
    ADD COLUMN original_reviewer_id uuid,
    ADD COLUMN appealed boolean NOT NULL DEFAULT false,
    ADD COLUMN appeal_reason varchar(2000),
    ADD COLUMN original_resolution text,
    ADD COLUMN original_outcome text,
    ADD COLUMN revision bigint NOT NULL DEFAULT 1,
    ADD CONSTRAINT paired_support_reference CHECK ((reference_type IS NULL)=(reference_id IS NULL));
CREATE INDEX support_reviewer ON auth_schema.support_cases(reviewer_id) WHERE reviewer_id IS NOT NULL;
-- Preserve the last decision maker on pre-migration closed cases for independent appeals.
UPDATE auth_schema.support_cases c SET original_reviewer_id=(
    SELECT a.actor_id FROM auth_schema.audit_log a WHERE a.target_id=c.id::text
    AND a.action IN ('CASE_RESOLVED','CASE_REJECTED') ORDER BY a.created_at DESC,a.id DESC LIMIT 1)
WHERE c.status IN ('RESOLVED','REJECTED');

-- Recover the earlier assignment only for staff who can still act on it.
UPDATE auth_schema.support_cases c SET reviewer_id=original_reviewer_id
WHERE original_reviewer_id IS NOT NULL AND c.user_id IS DISTINCT FROM original_reviewer_id
    AND EXISTS (SELECT 1 FROM auth_schema.users u
                WHERE u.id=c.original_reviewer_id AND u.is_active AND u.role='ROLE_ADMIN');
