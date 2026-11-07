import { attachDatabasePool } from "@vercel/functions";
import { Pool } from "pg";

let pool: Pool | null = null;

/** One small pool per server instance, as Neon recommends on Vercel. */
export function db() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: 3,
      // Neon sleeps when idle, so the first connection after a quiet spell can take a moment.
      connectionTimeoutMillis: 10_000,
    });
    attachDatabasePool(pool);
  }
  return pool;
}
