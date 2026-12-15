-- Registro de auditoría de acciones administrativas.
--
-- Cada fila dice quién hizo qué, sobre qué, cuándo y desde dónde.
-- Es de solo agregar: un trigger rechaza UPDATE, DELETE y TRUNCATE, y el
-- rol de la aplicación (devdesk_app) no tiene esos permisos sobre la tabla.
--
-- actor_id / actor_name: quién hizo la acción. El nombre se guarda como
--   foto del momento y no hay clave foránea: el registro tiene que seguir
--   existiendo aunque la cuenta cambie de nombre o se elimine.
-- action:      qué se hizo (lista cerrada).
-- target_type / target_id: sobre qué (un usuario o un incidente).
-- details:     valores antes y después (JSON).
-- ip_address / user_agent: desde dónde.

-- migrate:up
CREATE TABLE audit_logs (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id BIGINT NOT NULL,
    actor_name VARCHAR(100) NOT NULL,
    action VARCHAR(50) NOT NULL,
    target_type VARCHAR(20) NOT NULL,
    target_id BIGINT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address VARCHAR(45),
    user_agent VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT audit_logs_action_check CHECK (action IN (
        'user.create',
        'user.role_change',
        'user.status_change',
        'incident.status_change',
        'incident.priority_change',
        'incident.assign'
    )),

    CONSTRAINT audit_logs_target_type_check
        CHECK (target_type IN ('user', 'incident')),

    CONSTRAINT audit_logs_details_object_check
        CHECK (jsonb_typeof(details) = 'object')
);

CREATE INDEX idx_audit_logs_created_at ON audit_logs (created_at DESC, id DESC);
CREATE INDEX idx_audit_logs_actor ON audit_logs (actor_id, created_at DESC);
CREATE INDEX idx_audit_logs_target ON audit_logs (target_type, target_id, created_at DESC);

CREATE FUNCTION audit_logs_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is append-only: % is not allowed', TG_OP;
END;
$$;

CREATE TRIGGER audit_logs_no_update_delete
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION audit_logs_append_only();

CREATE TRIGGER audit_logs_no_truncate
    BEFORE TRUNCATE ON audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_append_only();

-- Los privilegios por defecto le dan UPDATE y DELETE al rol de la app en
-- cada tabla nueva: en esta se los sacamos. Solo si el rol existe (en CI y
-- en local los tests usan el rol dueño).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'devdesk_app') THEN
        REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM devdesk_app;
    END IF;
END
$$;

-- migrate:down
-- Borra el registro completo: solo para deshacer la migración en local.
DROP TABLE audit_logs;
DROP FUNCTION audit_logs_append_only();
