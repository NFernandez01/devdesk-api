-- Sesiones de refresh token (rotación y detección de reuso).

-- migrate:up
CREATE TABLE refresh_sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    user_id BIGINT NOT NULL
        REFERENCES users(id)
        ON DELETE CASCADE,

    family_id UUID NOT NULL,

    token_hash CHAR(64) NOT NULL UNIQUE,

    expires_at TIMESTAMPTZ NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    revoked_at TIMESTAMPTZ,

    replaced_by_token_hash CHAR(64),

    last_used_at TIMESTAMPTZ,

    CONSTRAINT refresh_sessions_token_hash_check
        CHECK (token_hash ~ '^[a-f0-9]{64}$'),

    CONSTRAINT refresh_sessions_replaced_hash_check
        CHECK (
            replaced_by_token_hash IS NULL
            OR replaced_by_token_hash ~ '^[a-f0-9]{64}$'
        ),

    CONSTRAINT refresh_sessions_expiration_check
        CHECK (expires_at > created_at)
);

CREATE INDEX idx_refresh_sessions_user_id
    ON refresh_sessions(user_id);

CREATE INDEX idx_refresh_sessions_family_id
    ON refresh_sessions(family_id);

CREATE INDEX idx_refresh_sessions_expires_at
    ON refresh_sessions(expires_at);

-- migrate:down
-- ATENCIÓN: cierra todas las sesiones activas (los usuarios deberán volver a iniciar sesión).
DROP TABLE refresh_sessions;
