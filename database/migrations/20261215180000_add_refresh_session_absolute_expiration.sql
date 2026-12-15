-- Duración máxima absoluta de una sesión (familia de refresh tokens).
-- Cada refresh renueva expires_at por 7 días, pero nunca más allá de
-- absolute_expires_at: al llegar a ese momento hay que volver a loguearse.

-- migrate:up
ALTER TABLE refresh_sessions
    ADD COLUMN absolute_expires_at TIMESTAMPTZ;

-- Sesiones existentes: 30 días desde el primer login de su familia.
UPDATE refresh_sessions AS rs
SET absolute_expires_at = family.started_at + INTERVAL '30 days'
FROM (
    SELECT family_id, MIN(created_at) AS started_at
    FROM refresh_sessions
    GROUP BY family_id
) AS family
WHERE rs.family_id = family.family_id;

-- El DEFAULT cubre al código anterior mientras dura el deploy
-- (inserta filas sin esta columna). El código nuevo siempre la envía.
ALTER TABLE refresh_sessions
    ALTER COLUMN absolute_expires_at SET DEFAULT NOW() + INTERVAL '30 days',
    ALTER COLUMN absolute_expires_at SET NOT NULL;

-- migrate:down
ALTER TABLE refresh_sessions
    DROP COLUMN absolute_expires_at;
