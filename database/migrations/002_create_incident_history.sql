-- Historial de cambios de estado de los incidentes.

-- migrate:up
CREATE TABLE incident_history (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    incident_id BIGINT NOT NULL
        REFERENCES incidents(id)
        ON DELETE CASCADE,

    changed_by BIGINT NOT NULL
        REFERENCES users(id)
        ON DELETE RESTRICT,

    old_status VARCHAR(20) NOT NULL,
    new_status VARCHAR(20) NOT NULL,

    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT incident_history_old_status_check
        CHECK (old_status IN ('open', 'in_progress', 'resolved', 'closed')),

    CONSTRAINT incident_history_new_status_check
        CHECK (new_status IN ('open', 'in_progress', 'resolved', 'closed')),

    CONSTRAINT incident_history_status_changed_check
        CHECK (old_status <> new_status)
);

CREATE INDEX idx_incident_history_incident_id_changed_at
    ON incident_history (incident_id, changed_at DESC);

-- migrate:down
-- ATENCIÓN: borra el historial de estados.
DROP TABLE incident_history;
