# DevDesk API

A RESTful API for IT support and incident management, built with Node.js, Express, and PostgreSQL.

DevDesk provides a backend solution for managing IT support incidents, handling user authentication, enforcing role-based access control, assigning technicians, and tracking incident status changes.

## Features

- **JWT Authentication** — User registration and login with JSON Web Tokens.
- **Role-Based Access Control (RBAC)** — Different permissions for users, administrators, and technicians.
- **Incident Management** — Create, retrieve, and manage IT support incidents.
- **Technician Assignment** — Administrators can assign incidents to technicians.
- **Incident Status History** — Track status changes and identify who performed them.
- **Pagination** — Paginated incident listing with metadata.
- **Filtering and Search** — Filter incidents by status and priority, and search by title or description.
- **API Documentation** — Interactive API documentation with Swagger UI and OpenAPI.
- **Automated Tests** — Integration tests using Node.js built-in test runner.

## Tech Stack

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| Express 5 | REST API framework |
| PostgreSQL 16 | Relational database |
| Docker Compose | Local database environment |
| JWT | Authentication |
| bcrypt | Password hashing |
| Swagger / OpenAPI | API documentation |
| Node.js Test Runner | Automated testing |

## Architecture

The project follows a layered architecture to separate responsibilities and improve maintainability.

```text
Client
  |
  v
Routes
  |
  v
Controllers
  |
  v
Services
  |
  v
Repositories
  |
  v
PostgreSQL
```

- **Routes:** Define API endpoints and apply authentication middleware.
- **Controllers:** Handle HTTP requests and responses.
- **Services:** Contain business logic and validation.
- **Repositories:** Handle database queries.
- **Middlewares:** Handle authentication and centralized error responses.
- **Config:** Contains database and Swagger configuration.

## Project Structure

```text
devdesk-api/
├── database/
│   └── migrations/      # dbmate migrations (source of truth for the schema)
├── src/
│   ├── config/
│   │   ├── database.js
│   │   └── swagger.js
│   ├── controllers/
│   │   ├── auth.controller.js
│   │   └── incident.controller.js
│   ├── middlewares/
│   │   ├── auth.middleware.js
│   │   └── error.middleware.js
│   ├── repositories/
│   │   ├── incident.repository.js
│   │   └── user.repository.js
│   ├── routes/
│   │   ├── auth.routes.js
│   │   └── incident.routes.js
│   ├── scripts/
│   │   ├── database-check.js
│   │   └── set-user-password.js
│   ├── services/
│   │   ├── auth.service.js
│   │   └── incident.service.js
│   ├── utils/
│   │   └── app-error.js
│   ├── app.js
│   └── server.js
├── tests/
│   └── incidents.test.js
├── .env.example
├── .gitignore
├── docker-compose.yml
├── package.json
└── README.md
```

## Prerequisites

Make sure you have installed:

- [Node.js](https://nodejs.org/) (20 or newer recommended).
- [Docker Desktop](https://www.docker.com/products/docker-desktop/).
- Git.

## Installation and Setup

### 1. Clone the repository

```bash
git clone https://github.com/NFernandez01/devdesk-api.git
cd devdesk-api
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Create your local environment file:

```powershell
Copy-Item .env.example .env
```

Update `.env` with your local configuration:

```env
DB_HOST=localhost

POSTGRES_DB=devdesk
POSTGRES_USER=devdesk
POSTGRES_PASSWORD=change_me
POSTGRES_PORT=5432

JWT_SECRET=change_me_with_a_secure_random_secret
JWT_EXPIRES_IN=15m
REFRESH_ROTATION_SECRET=change_me_with_another_secure_random_secret
```

Use strong, randomly generated secrets (at least 32 characters; the API refuses to start with a shorter `JWT_SECRET` or `REFRESH_ROTATION_SECRET`). Never commit your `.env` file or expose production credentials.

### 4. Start PostgreSQL with Docker Compose

```bash
docker compose up -d database
```

Check that the database container is running:

```bash
docker compose ps
```

### 5. Initialize the database

The schema is managed with [dbmate](https://github.com/amacneil/dbmate) migrations stored in `database/migrations/`.

Create the dbmate environment file. It must point to your **local** database only:

```powershell
Copy-Item .env.dbmate.example .env.dbmate
```

Then apply all pending migrations:

```bash
npm run db:migrate
```

dbmate records each applied migration in the `schema_migrations` table, so running `db:migrate` again only applies the new ones.

| Command | Purpose |
|---|---|
| `npm run db:status` | List applied and pending migrations |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:rollback` | Revert the most recent migration |
| `npm run db:new -- <name>` | Create a new migration file |

Each migration file has a `-- migrate:up` section (applies the change) and a `-- migrate:down` section (reverts it).

> Never edit a migration that has already been applied in production. Create a new one instead.

For production migrations, rollbacks, and data recovery, see [docs/database-operations.md](docs/database-operations.md).

### 6. Start the API

Development mode:

```bash
npm run dev
```

Production-style local start:

```bash
npm start
```

The API runs on:

```text
http://localhost:3000
```

## API Documentation

Swagger UI provides interactive documentation for the API.

Open:

[http://localhost:3000/api-docs/](http://localhost:3000/api-docs/)

OpenAPI specification:

[http://localhost:3000/api-docs.json](http://localhost:3000/api-docs.json)

You can use the **Authorize** button in Swagger UI to provide a JWT access token when testing protected endpoints.

The documentation is available only in local development. In production (`NODE_ENV=production`) both routes return `404`, so the full API map is not public.

## API Endpoints

All incident endpoints require JWT authentication.

### Health

| Method | Endpoint | Description |
|---|---|---|
| GET | `/health` | Check API health |

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| POST | `/auth/register` | Register a new user |
| POST | `/auth/login` | Authenticate and obtain a JWT |

### Incidents

| Method | Endpoint | Description |
|---|---|---|
| POST | `/incidents` | Create an incident |
| GET | `/incidents` | List incidents with pagination, filters, and search |
| GET | `/incidents/stats` | Dashboard statistics computed in the database (`days`: 7, 30 or 90; `tz`: IANA time zone), limited to what the user can see |
| GET | `/incidents/assigned` | List incidents assigned to the authenticated technician (same pagination and filters) |
| GET | `/incidents/:id` | Retrieve an incident |
| GET | `/incidents/:id/history` | Retrieve incident status history |
| GET | `/incidents/:id/comments` | Retrieve the incident's conversation, oldest first |
| POST | `/incidents/:id/comments` | Add a comment (`body`, up to 5000 characters) |
| PATCH | `/incidents/:id/status` | Update incident status |
| PATCH | `/incidents/:id/priority` | Update incident priority |
| PATCH | `/incidents/:id/assign` | Assign an incident to a technician |

### Users (admin only)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/users` | List users with pagination, search (name, email), role and status filters, and a summary of all accounts |
| POST | `/users` | Create a user |
| PATCH | `/users/:id/role` | Change a user's role |
| PATCH | `/users/:id/status` | Activate or deactivate a user |

### Notifications (any authenticated user, own notifications only)

| Method | Endpoint | Description |
|---|---|---|
| GET | `/notifications` | List my notifications, newest first (`page`, `limit` up to 50, `unread=true`), with the unread count |
| GET | `/notifications/unread-count` | Number of unread notifications |
| PATCH | `/notifications/:id/read` | Mark one of my notifications as read |
| POST | `/notifications/read-all` | Mark all my notifications as read |

## Authentication

DevDesk uses JWT Bearer authentication.

Register a user:

```http
POST /auth/register
Content-Type: application/json
```

```json
{
  "name": "John Doe",
  "email": "john@example.com",
  "password": "SecurePassword123"
}
```

New accounts are assigned the `user` role automatically.

Login:

```http
POST /auth/login
Content-Type: application/json
```

```json
{
  "email": "john@example.com",
  "password": "SecurePassword123"
}
```

The authentication response includes the user information and an access token.

For protected endpoints, include the token in the request:

```http
Authorization: Bearer YOUR_JWT_TOKEN
```

### Token lifetimes

| Token | Lifetime | Storage |
| --- | --- | --- |
| Access token (JWT, `HS256`, issuer `devdesk-api`, audience `devdesk-web`) | 15 minutes (`JWT_EXPIRES_IN`) | Frontend memory only |
| Refresh token | 7 days of inactivity, and at most 30 days after login | `HttpOnly` cookie `devdesk_refresh`; the database keeps only its SHA-256 hash |

`POST /auth/refresh` rotates the refresh token on every use. Reusing an old token revokes the whole session family. Thirty days after login the session ends even if it is used daily, and the user must log in again. Sessions that expired more than a day ago are deleted automatically (on about 1% of logins and refreshes).

## Example: Create an Incident

```http
POST /incidents
Authorization: Bearer YOUR_JWT_TOKEN
Content-Type: application/json
```

```json
{
  "title": "Unable to connect to VPN",
  "description": "The VPN connection fails when accessing the company network.",
  "priority": "high"
}
```

Available priorities:

- `low`
- `medium`
- `high`
- `critical`

New incidents are created with the `open` status by default.

## Example: List Incidents

```http
GET /incidents?page=1&limit=10&status=open&priority=high&search=VPN
Authorization: Bearer YOUR_JWT_TOKEN
```

Supported query parameters:

| Parameter | Description |
|---|---|
| `page` | Page number (default: 1) |
| `limit` | Items per page (default: 10, maximum: 100) |
| `status` | Filter by incident status |
| `priority` | Filter by incident priority |
| `search` | Search in incident title and description (up to 100 characters; `%` and `_` are literal) |
| `assignedTo` | Only incidents assigned to this technician ID |
| `unassigned` | `true` for incidents without a technician (not with `assignedTo`) |
| `createdFrom` | Created at or after this ISO 8601 date (inclusive) |
| `createdTo` | Created before this ISO 8601 date (exclusive) |
| `sortBy` | `created_at` (default), `updated_at` or `priority` (critical first) |
| `order` | `desc` (default) or `asc` |

Invalid values return `400`. Filters never widen access: regular users only see the incidents they created, and `/incidents/assigned` is always limited to the authenticated technician.

The response includes the incident data and pagination metadata:

```json
{
  "success": true,
  "data": [],
  "pagination": {
    "page": 1,
    "limit": 10,
    "totalItems": 25,
    "totalPages": 3,
    "hasNextPage": true,
    "hasPreviousPage": false
  }
}
```

## Lambda Package

`sam build` packages the function with the `Makefile` (`BuildMethod: makefile` in `template.yaml`). It is an allowlist: only `src/`, `package.json`, `package-lock.json` and the production dependencies (`npm ci --omit=dev`) go into the Lambda. Tests, docs, migrations, IAM policy files, workflows and any `.env` file stay out, even when building on a machine that has a local `.env`.

## AWS Permissions

Deployment roles, the Lambda's permissions and its permissions boundary are documented in [docs/aws-permissions.md](docs/aws-permissions.md). The policies live in the repository root and are applied to AWS manually.

## Input Validation

Shared rules live in `src/utils/validation.js`. Invalid input always gets a `400` with a message naming the problem, never a `500`.

| Field | Rule |
| --- | --- |
| Incident `title` | Text, trimmed, 1 to 150 characters, no control characters |
| Incident `description` | Text, trimmed, 1 to 5000 characters; line breaks and tabs allowed |
| User `name` | Text, trimmed, 1 to 100 characters, no control characters |
| `email` | Trimmed and lowercased, up to 150 characters, valid format |
| New password (register, user creation, `set-user-password`) | At least 12 characters and at most 72 bytes, bcrypt's limit. Login does not apply these limits. |
| IDs | Positive integer within the PostgreSQL `BIGINT` range |
| `search` | Up to 100 characters; `%` and `_` are matched literally |
| Request body | JSON object up to 32 KB. Malformed JSON → `400`, larger bodies → `413` |

Values are stored as received after trimming; HTML is not stripped. Escaping happens when displaying (React), and the frontend's Content Security Policy adds a second layer. As a safety net, database errors caused by invalid data (text too long, number out of range, invalid format, `CHECK` violation) return `400` instead of `500` and are logged as `[INVALID INPUT]`, so the missing validation can be added.

## CORS and Cookies

Only the frontend origins listed in `template.yaml` can call the API from a browser. They appear in two places that must stay identical:

- `CorsConfiguration.AllowOrigins` of `DevDeskHttpApi`: API Gateway answers preflights and adds the CORS headers in production.
- The `FRONTEND_ORIGINS` variable: `/auth` rejects any other `Origin` with `403` (CSRF protection for the refresh cookie).

`AllowOrigins` is a literal list on purpose: SAM does not resolve intrinsic functions such as `!Split` there, and API Gateway would silently keep its previous origins. `tests/template-origins.test.js` fails if the two lists differ, if an origin is not HTTPS, or if `AllowOrigins` uses a function.

Local development does not need this: without `FRONTEND_ORIGINS`, the API allows `http://localhost:5173`. Run the frontend against the local API, not production.

The refresh token cookie `devdesk_refresh` is `HttpOnly`, `Path=/auth` and has no `Domain` (sent only to the API). In production it is also `Secure`, `SameSite=None` and `Partitioned`: the frontend and the API are different sites, so browsers treat it as a third-party cookie, and `Partitioned` (CHIPS) lets Chrome keep it when third-party cookies are blocked. Each time the cookie is set or cleared, the API also clears the old unpartitioned version, so a stale, already rotated token is never sent.

## Audit Log

Administrative actions are recorded in `audit_logs`: creating users, changing a user's role or status, and changing an incident's status (by an admin), priority or technician. Each entry stores who did it (with their name at that moment), the target, the values before and after, the IP reported by API Gateway and the user agent.

- The entry is written in the same database transaction as the action: if one fails, neither is saved.
- The table is append-only: a trigger rejects `UPDATE`, `DELETE` and `TRUNCATE`, and the API's database role only has `SELECT` and `INSERT` on it.
- Status changes by the assigned technician stay in the incident history, not in the audit log.
- `GET /audit-logs` (admin only) lists entries with pagination and filters: `action`, `actorId`, `targetType` + `targetId`, `from`, `to`.

## Notifications

In-app notifications are created in the same transaction as the change that causes them:

- **Status change:** notifies the incident's creator and its assigned technician.
- **Assignment:** notifies the new technician, the previous one (on a reassignment) and the creator.
- **Comment:** notifies the creator and the assigned technician, with an excerpt of the comment.
- Whoever made the change is never notified, and setting the same value again creates nothing.
- Each user only sees and marks their own notifications; another user's ID returns `404`.
- Deleting an incident or a user deletes their notifications.

The frontend polls `GET /notifications/unread-count` while the tab is visible. Email is not sent: it would need a verified sending domain (Amazon SES).

## Incident Comments

Each incident has a conversation between its creator, the assigned technician and administrators:

- Only users who can see the incident can read or add comments; anyone else gets `404`, the same answer as for a missing incident.
- Comments cannot be edited or deleted: they are part of the incident's record.
- A closed incident keeps its conversation but rejects new comments with `409`.
- Adding a comment updates the incident's `updated_at` and notifies the creator and the technician (never the author).

## Rate Limiting

Login and registration are protected against brute-force attacks and mass account creation:

| Endpoint | Limit |
|---|---|
| `POST /auth/login` | 10 attempts per IP every 15 minutes |
| `POST /auth/login` | 5 failed attempts per email every 15 minutes (reset after a successful login) |
| `POST /auth/register` | 5 attempts per IP per hour |

When a limit is exceeded the API responds with `429 Too Many Requests` and a `Retry-After` header (seconds).

Counters are stored in PostgreSQL (`auth_rate_limits`) instead of memory, because AWS Lambda can run several instances at once and each one loses its memory when it restarts. On Lambda, the client IP is taken from API Gateway (`requestContext.http.sourceIp`); the `X-Forwarded-For` header is ignored because clients can forge it.

Limits are configured in `src/config/rate-limits.js`.

## User Roles and Permissions

| Role | Permissions |
|---|---|
| `user` | Create incidents and access incidents they created |
| `technician` | Access their own incidents and update incidents assigned to them |
| `admin` | Manage incidents, update priority, assign technicians, and access all incidents |

New registrations receive the `user` role by default. Administrative and technician roles must be assigned through an authorized administrative process.

## Incident Status Workflow

Available incident statuses:

- `open`
- `in_progress`
- `resolved`
- `closed`

Status changes are recorded in the incident history, including the user responsible for the change and the timestamp.

## Database

PostgreSQL is used as the primary relational database.

Main entities:

- `users` — User accounts, credentials, and roles.
- `incidents` — IT support incidents and assignments.
- `incident_history` — Audit history of incident status changes.
- `incident_comments` — Conversation inside each incident.
- `refresh_sessions` — Refresh token sessions and rotation tracking.
- `auth_rate_limits` — Rate limiting counters for login and registration.
- `schema_migrations` — Migrations applied by dbmate.

The schema includes foreign keys, check constraints, and indexes to enforce data integrity and support common queries.

## Testing

Run the automated test suite:

```bash
npm test
```

The project uses the built-in Node.js test runner with coverage reporting.

The integration tests require a running PostgreSQL database with all migrations applied (`npm run db:migrate`) and the test environment configured.

The tests create and delete data, so `npm test` refuses to run unless the database is local (`localhost`, `127.0.0.1` or `::1`, from `DATABASE_URL` or `DB_HOST`). A `.env` pointing at production stops the run before any connection is made. To allow another test host, such as a Docker service name, set `TEST_DATABASE_ALLOWED_HOSTS=db,other-host`.

## Author

**Nahuel Fernandez**

Backend Developer

GitHub: [NFernandez01](https://github.com/NFernandez01)

---
