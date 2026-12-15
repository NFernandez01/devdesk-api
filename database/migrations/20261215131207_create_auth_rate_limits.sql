-- Contadores de rate limiting para login y registro.
-- Se guardan en PostgreSQL porque Lambda puede tener varias instancias
-- y cada una pierde su memoria al reiniciarse.
--
-- key:      qué se está limitando, por ejemplo 'login:ip:203.0.113.7'
-- hits:     intentos dentro de la ventana actual
-- reset_at: cuándo vence la ventana y el contador vuelve a cero

-- migrate:up
CREATE TABLE auth_rate_limits (
    key VARCHAR(255) PRIMARY KEY,
    hits INTEGER NOT NULL DEFAULT 1,
    reset_at TIMESTAMPTZ NOT NULL,

    CONSTRAINT auth_rate_limits_hits_check
        CHECK (hits > 0)
);

CREATE INDEX idx_auth_rate_limits_reset_at
    ON auth_rate_limits (reset_at);

-- migrate:down
-- Solo se pierden contadores temporales: los bloqueos activos se levantan.
DROP TABLE auth_rate_limits;
