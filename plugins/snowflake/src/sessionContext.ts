import { PluginError, type SessionContext, type SessionOption, type SessionSetting } from "@table-craft/plugin-api";
import type { ShowRunner } from "./introspect.js";
import { quoteIdentifier } from "./language.js";

export const CONTEXT_KEYS = { role: "role", warehouse: "warehouse" } as const;

const LABELS: Readonly<Record<string, string>> = { role: "Role", warehouse: "Warehouse" };
const CURRENT_SQL = 'SELECT CURRENT_ROLE() AS "role", CURRENT_WAREHOUSE() AS "warehouse"';
/** Every role the user can switch to, inherited ones included, as a JSON array of names. */
const ROLES_SQL = 'SELECT CURRENT_AVAILABLE_ROLES() AS "roles"';
const WAREHOUSES_SQL = "SHOW WAREHOUSES";
/** `SHOW WAREHOUSES` writes sizes as `X-Small`, `Medium`; its state is `STARTED`, `SUSPENDED` or `RESIZING`. */
const STATES: Readonly<Record<string, string>> = { STARTED: "running", SUSPENDED: "suspended", RESIZING: "resizing" };

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function rolesOf(value: unknown): string[] {
  try {
    const parsed: unknown = JSON.parse(String(value));
    return Array.isArray(parsed) ? parsed.filter((role): role is string => typeof role === "string") : [];
  } catch {
    return [];
  }
}

/** One line on a warehouse: its size and whether it runs, so picking a suspended one is a choice. */
export function warehouseDetail(row: Readonly<Record<string, unknown>>): string | null {
  const size = text(row.size);
  const state = text(row.state);
  const parts = [size, state === null ? null : (STATES[state] ?? state.toLowerCase())].filter(
    (part): part is string => part !== null,
  );
  return parts.length === 0 ? null : parts.join(", ");
}

function unknownKey(key: string): PluginError {
  return new PluginError("statementFailed", `Snowflake has no session setting called ${key}; pick Role or Warehouse.`);
}

/** Role and warehouse: what a console may do and what it pays for, set with `USE` on that console only. */
export function snowflakeContext(run: ShowRunner): SessionContext {
  return {
    async settings(): Promise<readonly SessionSetting[]> {
      const [row] = await run(CURRENT_SQL);
      return Object.values(CONTEXT_KEYS).map((key) => ({
        key,
        label: LABELS[key] ?? key,
        current: text(row?.[key]),
      }));
    },
    async options(key: string): Promise<readonly SessionOption[]> {
      if (key === CONTEXT_KEYS.role) {
        const [row] = await run(ROLES_SQL);
        return rolesOf(row?.roles)
          .sort((left, right) => left.localeCompare(right))
          .map((value) => ({ value, detail: null }));
      }
      if (key === CONTEXT_KEYS.warehouse) {
        const rows = await run(WAREHOUSES_SQL);
        return rows.flatMap((row) => {
          const value = text(row.name);
          return value === null ? [] : [{ value, detail: warehouseDetail(row) }];
        });
      }
      throw unknownKey(key);
    },
    async set(key: string, value: string): Promise<void> {
      if (key !== CONTEXT_KEYS.role && key !== CONTEXT_KEYS.warehouse) throw unknownKey(key);
      await run(`USE ${key.toUpperCase()} ${quoteIdentifier(value)}`);
    },
  };
}
