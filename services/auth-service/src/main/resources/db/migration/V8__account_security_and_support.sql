ALTER TABLE auth_schema.refresh_tokens ADD COLUMN last_used_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE auth_schema.account_mfa (
 user_id uuid PRIMARY KEY REFERENCES auth_schema.users(id) ON DELETE CASCADE,
 secret text NOT NULL, enabled boolean NOT NULL DEFAULT false,
 setup_expires_at timestamptz NOT NULL DEFAULT now() + interval '10 minutes',
 last_counter bigint NOT NULL DEFAULT -1, recovery_hashes text NOT NULL DEFAULT ''
);
CREATE TABLE auth_schema.audit_log (
 id uuid PRIMARY KEY, actor_id uuid, action varchar(80) NOT NULL,
 target_id varchar(128), detail varchar(2000) NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_recent ON auth_schema.audit_log(created_at DESC);
CREATE INDEX audit_actor ON auth_schema.audit_log(actor_id,created_at DESC);
CREATE TABLE auth_schema.support_cases (
 id uuid PRIMARY KEY, user_id uuid REFERENCES auth_schema.users(id) ON DELETE SET NULL,
 category varchar(40) NOT NULL CHECK(category IN ('SUPPORT','MODERATION','DISPUTE','ACCOUNT_DELETION')),
 subject varchar(160) NOT NULL, reference varchar(200) NOT NULL DEFAULT '',
 description varchar(4000) NOT NULL, status varchar(30) NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','IN_REVIEW','RESOLVED','REJECTED')),
 resolution varchar(2000) NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX support_queue ON auth_schema.support_cases(status,created_at DESC);
CREATE INDEX support_user ON auth_schema.support_cases(user_id,created_at DESC);
