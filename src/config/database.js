
import "dotenv/config";
import pg from "pg";

import { databaseUrl } from "./secrets.js";

const { Pool } = pg;

const poolConfig = databaseUrl
  ? {
      connectionString: databaseUrl,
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
