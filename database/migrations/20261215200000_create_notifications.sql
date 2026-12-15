-- Notificaciones dentro de la app.
--
-- Se crean en la misma transacción que la acción que las origina:
-- - incident.status_changed: al creador y al técnico asignado.
-- - incident.assigned: al técnico asignado y al creador.
-- Nunca se notifica a quien hizo el cambio.
--
-- user_id:    destinatario (cada usuario solo ve las suyas).
-- incident_id: incidente relacionado. Si se borra, se borran sus avisos.
-- actor_name: quién hizo el cambio (foto del momento).
-- data:       valores del cambio (JSON), por ejemplo { "from": "open", "to": "resolved" }.
-- read_at:    cuándo la leyó (NULL = sin leer).

-- migrate:up
CREATE TABLE notifications (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    type VARCHAR(40) NOT NULL,
    incident_id BIGINT NOT NULL REFERENCES incidents (id) ON DELETE CASCADE,
    actor_name VARCHAR(100) NOT NULL,
    data JSONB NOT NULL DEFAULT '{}'::jsonb,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT notifications_type_check
        CHECK (type IN ('incident.status_changed', 'incident.assigned')),

    CONSTRAINT notifications_data_object_check
        CHECK (jsonb_typeof(data) = 'object')
);

-- Listado de un usuario, del más nuevo al más viejo.
CREATE INDEX idx_notifications_user_created
    ON notifications (user_id, created_at DESC, id DESC);

-- Contador de no leídas (la consulta que hace el frontend periódicamente).
CREATE INDEX idx_notifications_user_unread
    ON notifications (user_id)
    WHERE read_at IS NULL;

-- migrate:down
DROP TABLE notifications;
