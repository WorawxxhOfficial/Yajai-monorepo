/**
 * Database handle shared by production (node-postgres) and tests (PGlite). Repositories take `Db`,
 * which is also what `db.transaction()` hands to its callback, so the same code runs in or out of a
 * transaction.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { count, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { pgSchema, serial, text, type PgDatabase, type PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';
import { z } from 'zod';
import * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Database {
  db: Db;
  /** true when the database answers */
  ping: () => Promise<boolean>;
  /** true when every migration in the repo has been applied */
  migrationsCurrent: () => Promise<boolean>;
  close: () => Promise<void>;
}

export const MIGRATIONS_DIR = fileURLToPath(new URL('../../drizzle', import.meta.url));

/** drizzle's own bookkeeping table, declared so the readiness check can use the query builder. */
const pgMigrations = pgSchema('drizzle').table('__drizzle_migrations', {
  id: serial('id').primaryKey(),
  hash: text('hash').notNull(),
});

const JournalSchema = z.object({ entries: z.array(z.object({ tag: z.string() })) });

/** Number of migrations shipped with this build. */
export function shippedMigrations(): number {
  const raw: unknown = JSON.parse(readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, 'utf8'));
  return JournalSchema.parse(raw).entries.length;
}

/** Health helpers that work for any driver. */
export function healthChecks(db: Db): Pick<Database, 'ping' | 'migrationsCurrent'> {
  const expected = shippedMigrations();
  return {
    ping: async () => {
      await db.execute(sql`select 1`);
      return true;
    },
    migrationsCurrent: async () => {
      const [row] = await db.select({ n: count() }).from(pgMigrations);
      return (row?.n ?? 0) >= expected;
    },
  };
}

/** Production database: a pooled node-postgres connection; runs migrations before serving. */
export async function openPostgres(url: string): Promise<Database> {
  const pool = new Pool({ connectionString: url, max: 10 });
  const db = drizzle(pool, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  return { db, ...healthChecks(db), close: () => pool.end() };
}
