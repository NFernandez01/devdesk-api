
import "dotenv/config";
import pg from "pg";

import { databaseUrl } from "./secrets.js";

const { Pool } = pg;

// pg 8 already treats sslmode=prefer/require/verify-ca as verify-full and warns
// about it on every cold start. Asking for verify-full explicitly keeps the same
// certificate and host checks, silences the warning, and stays safe when pg 9
// switches those modes to libpq's weaker meaning.
export function withVerifiedSsl(connectionString) {
  const url = new URL(connectionString);
  const sslmode = url.searchParams.get("sslmode");

  if (["prefer", "require", "verify-ca"].includes(sslmode)) {
    url.searchParams.set("sslmode", "verify-full");
  }

  return url.toString();
}

const poolConfig = databaseUrl
  ? {
      connectionString: withVerifiedSsl(databaseUrl),
      max: 2,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000
    }
  : {
      host: process.env.DB_HOST,
      port: Number(process.env.POSTGRES_PORT),
      database: process.env.POSTGRES_DB,
      user: process.env.POSTGRES_USER,
      password: process.env.POSTGRES_PASSWORD,
      max: 2,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000
    };

export const pool = new Pool(poolConfig);

pool.on("error", (error) => {
  console.error("Unexpected PostgreSQL error:", error);
});
