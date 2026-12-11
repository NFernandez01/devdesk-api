
import "dotenv/config";
import pg from "pg";

const { Pool } = pg;

export const pool = new Pool({
  host: process.env.DB_HOST,
  port: Number(process.env.POSTGRES_PORT),
  database: process.env.POSTGRES_DB,
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
});

// Detecta errores inesperados en conexiones inactivas.
pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL error:", error);
});


/*

CREATE TABLE users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'user',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT users_role_check
        CHECK (role IN ('admin', 'user'))
);


CREATE TABLE incidents (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,

    title VARCHAR(150) NOT NULL,
    description TEXT NOT NULL,

    status VARCHAR(20) NOT NULL DEFAULT 'open',
    priority VARCHAR(20) NOT NULL DEFAULT 'medium',

    created_by BIGINT NOT NULL,
    assigned_to BIGINT,

    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT incidents_status_check
        CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),

    CONSTRAINT incidents_priority_check
        CHECK (priority IN ('low', 'medium', 'high', 'critical')),

    CONSTRAINT incidents_created_by_fk
        FOREIGN KEY (created_by)
        REFERENCES users(id)
        ON DELETE RESTRICT,

    CONSTRAINT incidents_assigned_to_fk
        FOREIGN KEY (assigned_to)
        REFERENCES users(id)
        ON DELETE SET NULL
);

CREATE INDEX idx_incidents_status
ON incidents(status);

CREATE INDEX idx_incidents_created_by
ON incidents(created_by);

CREATE INDEX idx_incidents_assigned_to
ON incidents(assigned_to);



INSERT INTO users (name, email, password_hash, role)
VALUES
(
    'Administrador',
    'admin@devdesk.local',
    'temporary_hash_admin',
    'admin'
),
(
    'Juan Perez',
    'juan@devdesk.local',
    'temporary_hash_user',
    'user'
);


*/