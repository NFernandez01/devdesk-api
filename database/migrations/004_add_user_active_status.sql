BEGIN;

ALTER TABLE users
ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE INDEX idx_users_active_admins
ON users (id)
WHERE role = 'admin' AND is_active = TRUE;

COMMIT;
