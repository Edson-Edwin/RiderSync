CREATE TABLE IF NOT EXISTS auth_schema.outbox_events (
    id UUID PRIMARY KEY,
    topic VARCHAR(255) NOT NULL,
    payload TEXT NOT NULL,
    published BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS auth_schema.refresh_tokens (
    id UUID PRIMARY KEY,
    token VARCHAR(255) NOT NULL UNIQUE,
    user_id UUID NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_refresh_tokens_user FOREIGN KEY (user_id) REFERENCES auth_schema.users(id) ON DELETE CASCADE
);

CREATE INDEX idx_outbox_published ON auth_schema.outbox_events(published, created_at);
CREATE INDEX idx_refresh_tokens_token ON auth_schema.refresh_tokens(token);
CREATE INDEX idx_refresh_tokens_user_id ON auth_schema.refresh_tokens(user_id);
