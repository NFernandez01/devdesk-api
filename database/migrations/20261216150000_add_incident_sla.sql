-- migrate:up

-- SLA (acuerdo de nivel de servicio) por prioridad: tiempo máximo hasta la
-- primera respuesta y hasta la resolución, en minutos corridos (no hábiles).
-- Los cambios de una política se aplican a los incidentes que se crean o
-- cambian de prioridad después: los vencimientos ya calculados no se mueven.
CREATE TABLE sla_policies (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    priority VARCHAR(20) NOT NULL UNIQUE,
    first_response_minutes INTEGER NOT NULL,
    resolution_minutes INTEGER NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT sla_policies_priority_check
        CHECK (priority IN ('low', 'medium', 'high', 'critical')),

    -- Hasta un año.
    CONSTRAINT sla_policies_first_response_check
        CHECK (first_response_minutes BETWEEN 1 AND 525600),

    CONSTRAINT sla_policies_resolution_check
        CHECK (resolution_minutes BETWEEN 1 AND 525600),

    CONSTRAINT sla_policies_order_check
        CHECK (resolution_minutes >= first_response_minutes)
);

INSERT INTO sla_policies (priority, first_response_minutes, resolution_minutes) VALUES
    ('critical', 60, 240),     -- 1 h / 4 h
    ('high', 240, 1440),       -- 4 h / 1 día
    ('medium', 480, 4320),     -- 8 h / 3 días
    ('low', 1440, 7200);       -- 1 día / 5 días

-- Vencimientos (fijados al crear o al cambiar la prioridad), cuándo se
-- cumplió cada objetivo y qué alerta ya se mandó de cada uno.
--
-- Primera respuesta: el primer comentario o cambio de estado de alguien que
-- no es quien creó el incidente (o pasarlo a resuelto/cerrado).
-- Resolución: pasar a resuelto o cerrado. Si se reabre, vuelve a correr
-- contra el mismo vencimiento.
ALTER TABLE incidents
    ADD COLUMN first_response_due_at TIMESTAMPTZ,
    ADD COLUMN resolution_due_at TIMESTAMPTZ,
    ADD COLUMN first_responded_at TIMESTAMPTZ,
    ADD COLUMN resolved_at TIMESTAMPTZ,
    ADD COLUMN first_response_alert VARCHAR(10),
    ADD COLUMN resolution_alert VARCHAR(10),
    ADD CONSTRAINT incidents_first_response_alert_check
        CHECK (first_response_alert IN ('warning', 'breached')),
    ADD CONSTRAINT incidents_resolution_alert_check
        CHECK (resolution_alert IN ('warning', 'breached'));

-- Incidentes existentes: vencimientos desde su creación con la política
-- de su prioridad actual.
UPDATE incidents i
SET
    first_response_due_at = i.created_at + make_interval(mins => p.first_response_minutes),
    resolution_due_at = i.created_at + make_interval(mins => p.resolution_minutes)
FROM sla_policies p
WHERE p.priority = i.priority;

-- Primera respuesta: lo primero que hizo alguien que no es el creador.
UPDATE incidents i
SET first_responded_at = first.at
FROM (
    SELECT incident_id, MIN(at) AS at
    FROM (
        SELECT h.incident_id, h.changed_at AS at
        FROM incident_history h
        INNER JOIN incidents x ON x.id = h.incident_id
        WHERE h.changed_by <> x.created_by
        UNION ALL
        SELECT c.incident_id, c.created_at
        FROM incident_comments c
        INNER JOIN incidents x ON x.id = c.incident_id
        WHERE c.author_id <> x.created_by
    ) actions
    GROUP BY incident_id
) first
WHERE first.incident_id = i.id;

-- Resolución: el último paso a resuelto o cerrado de los que siguen así.
UPDATE incidents i
SET resolved_at = COALESCE(
    (
        SELECT MAX(h.changed_at)
        FROM incident_history h
        WHERE h.incident_id = i.id AND h.new_status IN ('resolved', 'closed')
    ),
    i.updated_at
)
WHERE i.status IN ('resolved', 'closed');

UPDATE incidents
SET first_responded_at = resolved_at
WHERE first_responded_at IS NULL AND resolved_at IS NOT NULL;

-- Lo que ya estaba vencido al migrar no genera una ola de alertas.
UPDATE incidents
SET first_response_alert = 'breached'
WHERE first_responded_at IS NULL AND first_response_due_at < NOW();

UPDATE incidents
SET resolution_alert = 'breached'
WHERE resolved_at IS NULL AND resolution_due_at < NOW();

ALTER TABLE incidents
    ALTER COLUMN first_response_due_at SET NOT NULL,
    ALTER COLUMN resolution_due_at SET NOT NULL;

-- Todo incidente nuevo recibe sus vencimientos desde la política de su
-- prioridad, se cree desde la API o con SQL directo.
CREATE FUNCTION incidents_set_sla_due() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    policy sla_policies%ROWTYPE;
BEGIN
    IF NEW.first_response_due_at IS NULL OR NEW.resolution_due_at IS NULL THEN
        SELECT * INTO policy FROM sla_policies WHERE priority = NEW.priority;

        IF NOT FOUND THEN
            RAISE EXCEPTION 'Missing SLA policy for priority %', NEW.priority;
        END IF;

        NEW.first_response_due_at := COALESCE(
            NEW.first_response_due_at,
            NEW.created_at + make_interval(mins => policy.first_response_minutes)
        );
        NEW.resolution_due_at := COALESCE(
            NEW.resolution_due_at,
            NEW.created_at + make_interval(mins => policy.resolution_minutes)
        );
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER incidents_set_sla_due
    BEFORE INSERT ON incidents
    FOR EACH ROW EXECUTE FUNCTION incidents_set_sla_due();

-- Colas y alertas recorren solo los incidentes activos.
CREATE INDEX idx_incidents_active_resolution_due
    ON incidents (resolution_due_at)
    WHERE status IN ('open', 'in_progress');

CREATE INDEX idx_incidents_active_first_response_due
    ON incidents (first_response_due_at)
    WHERE status IN ('open', 'in_progress') AND first_responded_at IS NULL;

-- Avisos de vencimiento: por vencer y vencido.
ALTER TABLE notifications
    DROP CONSTRAINT notifications_type_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_type_check
    CHECK (type IN (
        'incident.status_changed',
        'incident.assigned',
        'incident.commented',
        'incident.sla_warning',
        'incident.sla_breached'
    ));

-- Auditoría de los cambios en las políticas.
ALTER TABLE audit_logs
    DROP CONSTRAINT audit_logs_action_check;

ALTER TABLE audit_logs
    ADD CONSTRAINT audit_logs_action_check CHECK (action IN (
        'user.create',
        'user.role_change',
        'user.status_change',
        'incident.status_change',
        'incident.priority_change',
        'incident.assign',
        'sla.policy_update'
    ));

ALTER TABLE audit_logs
    DROP CONSTRAINT audit_logs_target_type_check;

ALTER TABLE audit_logs
    ADD CONSTRAINT audit_logs_target_type_check
    CHECK (target_type IN ('user', 'incident', 'sla_policy'));

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'devdesk_app') THEN
        GRANT SELECT, UPDATE ON sla_policies TO devdesk_app;
    END IF;
END
$$;

-- migrate:down

-- audit_logs es de solo agregado: si hay registros de políticas, la vuelta
-- atrás falla a propósito en lugar de borrar auditoría.
ALTER TABLE audit_logs
    DROP CONSTRAINT audit_logs_target_type_check;

ALTER TABLE audit_logs
    ADD CONSTRAINT audit_logs_target_type_check
    CHECK (target_type IN ('user', 'incident'));

ALTER TABLE audit_logs
    DROP CONSTRAINT audit_logs_action_check;

ALTER TABLE audit_logs
    ADD CONSTRAINT audit_logs_action_check CHECK (action IN (
        'user.create',
        'user.role_change',
        'user.status_change',
        'incident.status_change',
        'incident.priority_change',
        'incident.assign'
    ));

DELETE FROM notifications WHERE type IN ('incident.sla_warning', 'incident.sla_breached');

ALTER TABLE notifications
    DROP CONSTRAINT notifications_type_check;

ALTER TABLE notifications
    ADD CONSTRAINT notifications_type_check
    CHECK (type IN ('incident.status_changed', 'incident.assigned', 'incident.commented'));

DROP TRIGGER incidents_set_sla_due ON incidents;
DROP FUNCTION incidents_set_sla_due();

DROP INDEX idx_incidents_active_first_response_due;
DROP INDEX idx_incidents_active_resolution_due;

ALTER TABLE incidents
    DROP CONSTRAINT incidents_resolution_alert_check,
    DROP CONSTRAINT incidents_first_response_alert_check,
    DROP COLUMN resolution_alert,
    DROP COLUMN first_response_alert,
    DROP COLUMN resolved_at,
    DROP COLUMN first_responded_at,
    DROP COLUMN resolution_due_at,
    DROP COLUMN first_response_due_at;

DROP TABLE sla_policies;
