import { pool } from "../config/database.js";

const REFRESH_REPLAY_GRACE_SECONDS = 10;

export const refreshSessionRepository = {
  async create(data) {
    const query = `
      INSERT INTO refresh_sessions (
        user_id,
        family_id,
        token_hash,
        expires_at
      )
      VALUES ($1, $2, $3, $4)
      RETURNING
        id,
        user_id,
        family_id,
        token_hash,
        expires_at,
        created_at;
    `;

    const values = [
      data.userId,
      data.familyId,
      data.tokenHash,
      data.expiresAt
    ];

    const result = await pool.query(query, values);

    return result.rows[0];
  },

  async findByTokenHash(tokenHash) {
    const query = `
      SELECT
        id,
        user_id,
        family_id,
        token_hash,
        expires_at,
        created_at,
        revoked_at,
        replaced_by_token_hash,
        last_used_at
      FROM refresh_sessions
      WHERE token_hash = $1;
    `;

    const result = await pool.query(query, [tokenHash]);

    return result.rows[0] || null;
  },

  async revoke(tokenHash) {
    const query = `
      UPDATE refresh_sessions
      SET revoked_at = NOW()
      WHERE token_hash = $1
        AND revoked_at IS NULL
      RETURNING id;
    `;

    const result = await pool.query(query, [tokenHash]);

    return result.rowCount > 0;
  },

  async revokeAllForUser(userId) {
    const query = `
      UPDATE refresh_sessions
      SET revoked_at = NOW()
      WHERE user_id = $1
        AND revoked_at IS NULL
      RETURNING id;
    `;

    const result = await pool.query(query, [userId]);

    return result.rowCount;
  },

  async rotate(tokenHash, newSession) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const sessionResult = await client.query(
        `
          SELECT *
          FROM refresh_sessions
          WHERE token_hash = $1
          FOR UPDATE;
        `,
        [tokenHash]
      );

      const session = sessionResult.rows[0];

      if (!session) {
        await client.query("COMMIT");
        return { status: "not_found" };
      }

      if (session.revoked_at) {
        if (session.replaced_by_token_hash) {
          const replayResult = await client.query(
            `
              SELECT
                successor.*,
                (
                  $3::timestamptz IS NOT NULL
                  AND $3::timestamptz <= NOW()
                  AND $3::timestamptz >=
                    NOW() - ($4 * INTERVAL '1 second')
                ) AS within_grace
              FROM refresh_sessions AS successor
              WHERE successor.token_hash = $1
                AND successor.family_id = $2
              FOR UPDATE;
            `,
            [
              session.replaced_by_token_hash,
              session.family_id,
              session.last_used_at,
              REFRESH_REPLAY_GRACE_SECONDS
            ]
          );

          const successor = replayResult.rows[0];

          if (
            successor &&
            successor.token_hash === newSession.tokenHash &&
            successor.within_grace &&
            !successor.revoked_at &&
            new Date(successor.expires_at) > new Date()
          ) {
            await client.query("COMMIT");

            return {
              status: "replayed",
              session: successor
            };
          }

          await client.query(
            `
              UPDATE refresh_sessions
              SET revoked_at = COALESCE(revoked_at, NOW())
              WHERE family_id = $1;
            `,
            [session.family_id]
          );

          await client.query("COMMIT");

          return { status: "reused" };
        }

        await client.query("COMMIT");
        return { status: "revoked" };
      }

      if (new Date(session.expires_at) <= new Date()) {
        await client.query(
          `
            UPDATE refresh_sessions
            SET revoked_at = NOW()
            WHERE id = $1;
          `,
          [session.id]
        );

        await client.query("COMMIT");
        return { status: "expired" };
      }

      await client.query(
        `
          UPDATE refresh_sessions
          SET
            revoked_at = NOW(),
            last_used_at = NOW(),
            replaced_by_token_hash = $1
          WHERE id = $2;
        `,
        [newSession.tokenHash, session.id]
      );

      const newSessionResult = await client.query(
        `
          INSERT INTO refresh_sessions (
            user_id,
            family_id,
            token_hash,
            expires_at
          )
          VALUES ($1, $2, $3, $4)
          RETURNING
            id,
            user_id,
            family_id,
            token_hash,
            expires_at,
            created_at,
            revoked_at;
        `,
        [
          session.user_id,
          session.family_id,
          newSession.tokenHash,
          newSession.expiresAt
        ]
      );

      await client.query("COMMIT");

      return {
        status: "rotated",
        session: newSessionResult.rows[0]
      };
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("Refresh session rollback failed:", rollbackError);
      }

      throw error;
    } finally {
      client.release();
    }
  }
};
