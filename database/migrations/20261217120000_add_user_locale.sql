-- Idioma de la interfaz elegido por cada usuario ("es" o "en"). NULL: no
-- eligió; el frontend usa el idioma del navegador.

-- migrate:up
ALTER TABLE users
ADD COLUMN locale VARCHAR(5) NULL
CONSTRAINT users_locale_check CHECK (locale IN ('es', 'en'));

-- migrate:down
-- ATENCIÓN: se pierde el idioma elegido por cada usuario.
ALTER TABLE users
DROP COLUMN locale;
