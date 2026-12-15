-- Agrega el rol 'technician' a los roles válidos de usuario.

-- migrate:up
ALTER TABLE users
DROP CONSTRAINT users_role_check;

ALTER TABLE users
ADD CONSTRAINT users_role_check
CHECK (
    role IN ('admin', 'user', 'technician')
);

-- migrate:down
-- Falla si todavía existen usuarios con rol 'technician':
-- hay que reasignarlos antes de revertir.
ALTER TABLE users
DROP CONSTRAINT users_role_check;

ALTER TABLE users
ADD CONSTRAINT users_role_check
CHECK (
    role IN ('admin', 'user')
);
