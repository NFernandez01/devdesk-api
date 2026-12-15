-- Rol de la aplicación con permisos mínimos: solo lee y escribe datos.
--
-- La API se conecta como devdesk_app. Las migraciones siguen corriendo con
-- el rol dueño de las tablas (neondb_owner en producción). Así, aunque
-- alguien lograra ejecutar SQL a través de la API, no podría borrar ni
-- modificar tablas, crear roles ni tocar el registro de migraciones.
--
-- Se ejecuta con el rol dueño de las tablas, pasando la contraseña como
-- variable de psql (nunca escrita en este archivo):
--
--   psql "$OWNER_DATABASE_URL" -v ON_ERROR_STOP=1 \
--        -v app_password="$APP_PASSWORD" -f database/roles/app-role.sql
--
-- Es idempotente: se puede volver a ejecutar (por ejemplo, para cambiar la
-- contraseña) sin efectos adicionales.

\set QUIET on

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'devdesk_app') THEN
    CREATE ROLE devdesk_app;
  END IF;
END
$$;

-- Puede iniciar sesión, pero no crea bases ni roles. SUPERUSER,
-- REPLICATION y BYPASSRLS ya están desactivados por defecto (y en Neon solo
-- un superusuario puede nombrarlos): se verifica más abajo.
ALTER ROLE devdesk_app
  WITH LOGIN NOCREATEDB NOCREATEROLE
  PASSWORD :'app_password';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_roles
    WHERE rolname = 'devdesk_app'
      AND (rolsuper OR rolreplication OR rolbypassrls OR rolcreaterole OR rolcreatedb)
  ) THEN
    RAISE EXCEPTION 'devdesk_app tiene atributos privilegiados';
  END IF;
END
$$;

-- Ninguna consulta de la API debería tardar más de 10 segundos: si una se
-- cuelga, Postgres la corta en lugar de dejarla consumiendo recursos.
ALTER ROLE devdesk_app SET statement_timeout = '10s';

DO $$
BEGIN
  EXECUTE format(
    'GRANT CONNECT ON DATABASE %I TO devdesk_app',
    current_database()
  );
END
$$;

GRANT USAGE ON SCHEMA public TO devdesk_app;

-- Datos: leer, crear, modificar y borrar filas. Sin TRUNCATE, sin DDL.
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO devdesk_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO devdesk_app;

-- El registro de migraciones es solo del rol de migraciones.
REVOKE ALL ON TABLE schema_migrations FROM devdesk_app;

-- La auditoría es de solo agregar: la app puede leer e insertar, nunca
-- modificar ni borrar. (El GRANT de arriba la incluye si ya existe.)
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE audit_logs FROM devdesk_app;
  END IF;
END
$$;

-- Las tablas que creen migraciones futuras (con este mismo rol dueño)
-- reciben los mismos permisos automáticamente.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO devdesk_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO devdesk_app;

\set QUIET off
\echo 'devdesk_app configurado'
