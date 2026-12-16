-- migrate:up

-- Conversación dentro de un incidente entre quien lo creó, el técnico
-- asignado y los administradores.
--
-- Los comentarios no se editan ni se borran desde la API: son parte del
-- registro de lo que pasó con el incidente. Si se borra el incidente, se
-- borran sus comentarios; una cuenta con comentarios no se puede borrar
-- (se desactiva).
CREATE TABLE incident_comments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    incident_id BIGINT NOT NULL
        REFERENCES incidents (id)
        ON DELETE CASCADE,

    author_id BIGINT NOT NULL
        REFERENCES users (id)
        ON DELETE RESTRICT,

    body TEXT NOT NULL,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT incident_comments_body_length_check
        CHECK (char_length(body) BETWEEN 1 AND 5000)
);

CREATE INDEX idx_incident_comments_incident_created
    ON incident_comments (incident_id, created_at, id);

-- Nuevo tipo de aviso: alguien comentó en un incidente.
ALTER TABLE notifications
    DROP CONSTRAINT notifications_type_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('incident.status_changed', 'incident.assigned', 'incident.commented'));

-- migrate:down

DELETE FROM notifications WHERE type = 'incident.commented';

ALTER TABLE notifications
    DROP CONSTRAINT notifications_type_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('incident.status_changed', 'incident.assigned'));

DROP TABLE incident_comments;
