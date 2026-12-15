-- Permite activar o desactivar cuentas de usuario.

-- migrate:up
ALTER TABLE users
ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX idx_users_active_admins
ON users (id)
WHERE role = 'admin' AND is_active = TRUE;

-- migrate:down
-- ATENCIÓN: se pierde qué cuentas estaban desactivadas.
DROP INDEX idx_users_active_admins;

ALTER TABLE users
DROP COLUMN is_active;
