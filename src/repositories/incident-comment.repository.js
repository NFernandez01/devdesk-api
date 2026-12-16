import { pool } from "../config/database.js";
import { notificationRepository } from "./notification.repository.js";

// Largo máximo del extracto que se guarda en el aviso.
const EXCERPT_LENGTH = 140;

// Un usuario ve el incidente si es admin, si lo creó o si lo tiene asignado
// (la misma regla que el detalle y el historial).
const VISIBLE_TO = "($2 = 'admin' OR created_by = $3 OR assigned_to = $3)";

const SELECT_COMMENT = `
  c.id,
  c.incident_id,
  c.author_id,
  u.name AS author_name,
  u.role AS author_role,
  c.body,
  c.created_at
`;

function excerpt(text) {
  return text.length > EXCERPT_LENGTH
    ? `${text.slice(0, EXCERPT_LENGTH - 1).trimEnd()}…`
    : text;
}

export const incidentCommentRepository = {
  /**
   * Comentarios de un incidente, del más viejo al más nuevo. Devuelve null
   * si el incidente no existe o el usuario no puede verlo.
   */
  async findByIncident(incidentId, user) {
    const access = await pool.query(
      `SELECT id FROM incidents WHERE id = $1 AND ${VISIBLE_TO};`,
      [incidentId, user.role, user.id]
    );

    if (!access.rows[0]) {
      return null;
    }

    const result = await pool.query(
      `
        SELECT ${SELECT_COMMENT}
        FROM incident_comments c
        INNER JOIN users u ON u.id = c.author_id
        WHERE c.incident_id = $1
        ORDER BY c.created_at ASC, c.id ASC;
      `,
      [incidentId]
    );

    return result.rows;
  },

  /**
   * Agrega un comentario y avisa al creador y al técnico asignado (nunca a
   * quien comentó), todo en una transacción.
   *
   * Devuelve { comment }, o { error: "not_found" | "closed" }.
   */
  async create(incidentId, user, body) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // FOR UPDATE: el incidente no puede cerrarse ni reasignarse mientras
      // se guarda el comentario (y después se actualiza su updated_at).
      const incidentResult = await client.query(
        `
          SELECT id, status, created_by, assigned_to
          FROM incidents
          WHERE id = $1 AND ${VISIBLE_TO}
          FOR UPDATE;
        `,
        [incidentId, user.role, user.id]
      );

      const incident = incidentResult.rows[0];

      if (!incident) {
        await client.query("ROLLBACK");
        return { error: "not_found" };
      }

      if (incident.status === "closed") {
        await client.query("ROLLBACK");
        return { error: "closed" };
      }

      const inserted = await client.query(
        `
          INSERT INTO incident_comments (incident_id, author_id, body)
          VALUES ($1, $2, $3)
          RETURNING id;
        `,
        [incidentId, user.id, body]
      );

      const result = await client.query(
        `
          SELECT ${SELECT_COMMENT}
          FROM incident_comments c
          INNER JOIN users u ON u.id = c.author_id
          WHERE c.id = $1;
        `,
        [inserted.rows[0].id]
      );

      // Un comentario es actividad en el incidente. Si lo escribe alguien
      // que no es el creador, cuenta como primera respuesta del SLA.
      await client.query(
        `
          UPDATE incidents
          SET
            updated_at = NOW(),
            first_responded_at = CASE
              WHEN first_responded_at IS NULL AND created_by <> $2::BIGINT THEN NOW()
              ELSE first_responded_at
            END
          WHERE id = $1;
        `,
        [incidentId, user.id]
      );

      await notificationRepository.notifyIncident(client, {
        recipientIds: [incident.created_by, incident.assigned_to],
        actorId: user.id,
        type: "incident.commented",
        incidentId,
        data: {
          commentId: String(inserted.rows[0].id),
          excerpt: excerpt(body)
        }
      });

      await client.query("COMMIT");

      return { comment: result.rows[0] };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
};
