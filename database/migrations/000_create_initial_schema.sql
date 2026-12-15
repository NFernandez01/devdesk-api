-- Esquema inicial de DevDesk: usuarios e incidentes.
-- Las migraciones siguientes (001 en adelante) construyen sobre estas tablas.

-- migrate:up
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

-- migrate:down
-- ATENCIÓN: borra todas las tablas base y sus datos.
DROP TABLE incidents;
DROP TABLE users;
