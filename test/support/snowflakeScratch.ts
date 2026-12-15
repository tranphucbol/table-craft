import { readFileSync } from "node:fs";
import { join } from "node:path";
import snowflake from "@table-craft/plugin-snowflake";
import type { Row, Session } from "@table-craft/plugin-api";
import { SNOWFLAKE_SCRATCH_PREFIX } from "./databases.js";

const SEED = join(import.meta.dirname, "..", "db", "schema", "snowflake.sql");
/** Scratch databases older than this are left over from a run that died, and are dropped. */
const STALE_AFTER_MS = 6 * 60 * 60 * 1_000;

/** A database name no other run uses: the scratch prefix and the time, base 36. */
export function scratchDatabaseName(): string {
  return `${SNOWFLAKE_SCRATCH_PREFIX}${Date.now().toString(36).toUpperCase()}`;
}

export async function rows(session: Session, sql: string): Promise<Row[]> {
  const result = await session.execute(sql);
  const all: Row[] = [];
  for await (const row of result.rows) all.push(row);
  return all;
}

export function openSnowflake(config: Readonly<Record<string, string>>): Promise<Session> {
  return snowflake.connect(snowflake.connectionSchema.parse(config), { readOnly: false });
}

async function dropStale(session: Session, keep: string): Promise<void> {
  const result = await session.execute(`SHOW DATABASES LIKE '${SNOWFLAKE_SCRATCH_PREFIX}%'`);
  const nameAt = result.columns.findIndex((column) => column.name === "name");
  const createdAt = result.columns.findIndex((column) => column.name === "created_on");
  const listed: Row[] = [];
  for await (const row of result.rows) listed.push(row);
  for (const row of listed) {
    const name = row[nameAt];
    const created = row[createdAt];
    if (typeof name !== "string" || typeof created !== "string") continue;
    if (name !== keep && Date.now() - Date.parse(created) > STALE_AFTER_MS) {
      await rows(session, `DROP DATABASE IF EXISTS "${name}"`);
    }
  }
}

/** Creates `database` with the `SHOP` schema of `test/db/schema/snowflake.sql`, dropping stale scratch databases first. */
export async function seedScratch(session: Session, database: string): Promise<void> {
  await dropStale(session, database);
  await rows(session, `CREATE DATABASE "${database}"`);
  for (const span of snowflake.language.split(readFileSync(SEED, "utf8"))) {
    await rows(session, span.sql);
  }
}

export async function dropScratch(session: Session, database: string): Promise<void> {
  await rows(session, `DROP DATABASE IF EXISTS "${database}"`);
}
