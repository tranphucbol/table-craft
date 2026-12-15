import {
  byName,
  DefinitionNotFoundError,
  PluginError,
  type ColumnMeta,
  type DefinitionReader,
  type ForeignKey,
  type Introspector,
  type Key,
  type Namespace,
  type NamespaceCatalog,
  type Relation,
  type RelationKind,
  type Routine,
  type RoutineParameter,
} from "@table-craft/plugin-api";
import { codeOf } from "./failures.js";
import { quoteIdentifier } from "./language.js";

/** One `SHOW` row, its column names lower case as Snowflake prints them. */
export type ShowRow = Readonly<Record<string, unknown>>;

/** Runs one statement on the session and answers its rows as objects. */
export type ShowRunner = (sql: string) => Promise<readonly ShowRow[]>;

/**
 * `SHOW` prints at most this many rows; a schema with more columns is read table by table.
 * https://docs.snowflake.com/en/sql-reference/sql/show-columns
 */
export const SHOW_ROW_LIMIT = 10_000;
/** Tables whose columns are read at once when a schema's columns overflow `SHOW_ROW_LIMIT`. */
const PARALLEL_TABLE_READS = 4;
/** Snowflake's own catalog: an application database in new accounts, and each database's schema. */
const SYSTEM_DATABASES = new Set(["SNOWFLAKE"]);
const SYSTEM_SCHEMAS = new Set(["INFORMATION_SCHEMA"]);
const YES = new Set(["Y", "YES", "TRUE", "true"]);
/** `does not exist or not authorized`, which `GET_DDL` answers for a name of another kind too. */
const OBJECT_NOT_FOUND = "002003";
const DDL_KINDS = ["TABLE", "VIEW"] as const;
/** `MY_FN(NUMBER, VARCHAR) RETURN NUMBER`, as `SHOW FUNCTIONS` and `SHOW PROCEDURES` print `arguments`. */
const ARGUMENTS = /^.*?\((.*)\)\s*RETURN\s+(.+)$/su;
const DEFAULT_ARGUMENT = /^DEFAULT\s+/iu;

/** A string, number or boolean cell as text; anything else as empty text. */
export function scalarText(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") return String(value);
  return "";
}

function text(row: ShowRow, key: string): string {
  return scalarText(row[key]);
}

function nullableText(row: ShowRow, key: string): string | null {
  const value = text(row, key);
  return value === "" ? null : value;
}

function flag(row: ShowRow, key: string): boolean {
  const value = row[key];
  return value === true || YES.has(text(row, key));
}

/** A Snowflake string literal, which reads backslash escapes. */
function stringLiteral(name: string): string {
  return `'${name.replace(/\\/gu, "\\\\").replace(/'/gu, "''")}'`;
}

function schemaName(path: readonly string[]): string {
  return path.map(quoteIdentifier).join(".");
}

/** `{"type":"FIXED","precision":38,"scale":0,"nullable":true}`, as `SHOW COLUMNS` prints `data_type`. */
export function columnType(dataType: string): { readonly type: string; readonly nullable: boolean | null } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(dataType);
  } catch {
    return { type: dataType, nullable: null };
  }
  if (typeof parsed !== "object" || parsed === null) return { type: dataType, nullable: null };
  const json = parsed as Readonly<Record<string, unknown>>;
  const kind = typeof json.type === "string" ? json.type : dataType;
  const nullable = typeof json.nullable === "boolean" ? json.nullable : null;
  const size = (key: string): string => (typeof json[key] === "number" ? String(json[key]) : "");
  if (kind === "FIXED") return { type: `NUMBER(${size("precision")},${size("scale")})`, nullable };
  if (kind === "TEXT") return { type: json.length === undefined ? "VARCHAR" : `VARCHAR(${size("length")})`, nullable };
  if (kind === "BINARY") return { type: json.length === undefined ? "BINARY" : `BINARY(${size("length")})`, nullable };
  if (kind === "REAL") return { type: "FLOAT", nullable };
  if (kind.startsWith("TIMESTAMP") || kind === "TIME") {
    return { type: json.scale === undefined ? kind : `${kind}(${size("scale")})`, nullable };
  }
  return { type: kind, nullable };
}

/** The keys a `SHOW … KEYS` listing holds, one per constraint, columns in key order. */
function keysOf(rows: readonly ShowRow[], tableKey: string, nameKey: string, columnKey: string): Map<string, Key[]> {
  const byTable = new Map<string, Map<string, { name: string; columns: [number, string][] }>>();
  for (const row of rows) {
    const table = text(row, tableKey);
    const name = text(row, nameKey);
    const keys = byTable.get(table) ?? new Map<string, { name: string; columns: [number, string][] }>();
    const key = keys.get(name) ?? { name, columns: [] };
    key.columns.push([Number(text(row, "key_sequence")), text(row, columnKey)]);
    keys.set(name, key);
    byTable.set(table, keys);
  }
  const result = new Map<string, Key[]>();
  for (const [table, keys] of byTable) {
    result.set(
      table,
      [...keys.values()].map((key) => ({
        name: key.name,
        columns: key.columns.sort(([left], [right]) => left - right).map(([, column]) => column),
      })),
    );
  }
  return result;
}

function foreignKeysOf(rows: readonly ShowRow[]): Map<string, ForeignKey[]> {
  const grouped = new Map<string, ShowRow[]>();
  for (const row of rows) {
    const id = `${text(row, "fk_table_name")}\u0000${text(row, "fk_name")}`;
    grouped.set(id, [...(grouped.get(id) ?? []), row]);
  }
  const result = new Map<string, ForeignKey[]>();
  for (const group of grouped.values()) {
    const ordered = [...group].sort(
      (left, right) => Number(text(left, "key_sequence")) - Number(text(right, "key_sequence")),
    );
    const [first] = ordered;
    if (first === undefined) continue;
    const table = text(first, "fk_table_name");
    const key: ForeignKey = {
      name: text(first, "fk_name"),
      columns: ordered.map((row) => text(row, "fk_column_name")),
      target: {
        path: [text(first, "pk_database_name"), text(first, "pk_schema_name")],
        relation: text(first, "pk_table_name"),
        columns: ordered.map((row) => text(row, "pk_column_name")),
      },
      onDelete: text(first, "delete_rule") || "NO ACTION",
      onUpdate: text(first, "update_rule") || "NO ACTION",
    };
    result.set(table, [...(result.get(table) ?? []), key]);
  }
  return result;
}

function columnsOf(rows: readonly ShowRow[]): Map<string, ColumnMeta[]> {
  const result = new Map<string, ColumnMeta[]>();
  for (const row of rows) {
    const table = text(row, "table_name");
    const columns = result.get(table) ?? [];
    const { type, nullable } = columnType(text(row, "data_type"));
    columns.push({
      name: text(row, "column_name"),
      position: columns.length + 1,
      type,
      nullable: nullable ?? flag(row, "null?"),
      default: nullableText(row, "default"),
      comment: nullableText(row, "comment"),
      autoIncrement: text(row, "autoincrement") !== "",
    });
    result.set(table, columns);
  }
  return result;
}

/** `NUMBER, VARCHAR DEFAULT` from the `arguments` column; Snowflake prints types, not names. */
export function routineOf(row: ShowRow, kind: Routine["kind"]): Routine {
  const match = ARGUMENTS.exec(text(row, "arguments"));
  const signature = match?.[1]?.trim() ?? "";
  const parameters: RoutineParameter[] = signature
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .map((part) => ({
      name: null,
      type: part.replace(DEFAULT_ARGUMENT, ""),
      mode: "in",
      hasDefault: DEFAULT_ARGUMENT.test(part),
    }));
  return {
    name: text(row, "name"),
    kind,
    signature: parameters.map((parameter) => parameter.type).join(", "),
    parameters,
    returns: kind === "function" ? (match?.[2]?.trim() ?? null) : null,
  };
}

function relationKind(row: ShowRow, view: boolean): RelationKind {
  if (!view) return "table";
  return flag(row, "is_materialized") ? "materializedView" : "view";
}

/**
 * The schema tree from `SHOW` commands alone: they run in Snowflake's cloud services, so reading
 * the tree never resumes a warehouse or spends its credits (decision 178).
 */
export function snowflakeIntrospector(run: ShowRunner): Introspector & DefinitionReader {
  const fail = (cause: unknown): PluginError =>
    cause instanceof PluginError
      ? cause
      : new PluginError("introspectionFailed", cause instanceof Error ? cause.message : String(cause), { cause });

  async function namespaces(): Promise<Namespace[]> {
    try {
      const [databases, schemas] = await Promise.all([run("SHOW DATABASES"), run("SHOW SCHEMAS IN ACCOUNT")]);
      const currentDatabase = databases.find((row) => flag(row, "is_current"));
      const listed: Namespace[] = databases.map((row) => ({
        path: [text(row, "name")],
        name: text(row, "name"),
        kind: "database",
        system: SYSTEM_DATABASES.has(text(row, "name")),
        current: false,
      }));
      for (const row of schemas) {
        const database = text(row, "database_name");
        const name = text(row, "name");
        listed.push({
          path: [database, name],
          name,
          kind: "schema",
          system: SYSTEM_DATABASES.has(database) || SYSTEM_SCHEMAS.has(name),
          current:
            currentDatabase !== undefined && database === text(currentDatabase, "name") && flag(row, "is_current"),
        });
      }
      return listed;
    } catch (cause) {
      throw fail(cause);
    }
  }

  async function columnsIn(scope: string, tables: readonly string[]): Promise<readonly ShowRow[]> {
    const rows = await run(`SHOW COLUMNS IN SCHEMA ${scope}`);
    if (rows.length < SHOW_ROW_LIMIT) return rows;
    const perTable: ShowRow[][] = [];
    for (let start = 0; start < tables.length; start += PARALLEL_TABLE_READS) {
      const batch = tables.slice(start, start + PARALLEL_TABLE_READS);
      perTable.push(
        ...(await Promise.all(
          batch.map(async (table) => [...(await run(`SHOW COLUMNS IN TABLE ${scope}.${quoteIdentifier(table)}`))]),
        )),
      );
    }
    return perTable.flat();
  }

  async function describe(path: readonly string[]): Promise<NamespaceCatalog> {
    if (path.length !== 2) return { path, relations: [], routines: [], sequences: [] };
    const scope = schemaName(path);
    try {
      const [tables, views, primary, unique, imported, functions, procedures, sequences] = await Promise.all([
        run(`SHOW TABLES IN SCHEMA ${scope}`),
        run(`SHOW VIEWS IN SCHEMA ${scope}`),
        run(`SHOW PRIMARY KEYS IN SCHEMA ${scope}`),
        run(`SHOW UNIQUE KEYS IN SCHEMA ${scope}`),
        run(`SHOW IMPORTED KEYS IN SCHEMA ${scope}`),
        run(`SHOW USER FUNCTIONS IN SCHEMA ${scope}`),
        run(`SHOW PROCEDURES IN SCHEMA ${scope}`),
        run(`SHOW SEQUENCES IN SCHEMA ${scope}`),
      ]);
      const relationRows = [
        ...tables.map((row) => ({ row, view: false })),
        ...views.map((row) => ({ row, view: true })),
      ];
      const columns = columnsOf(
        await columnsIn(
          scope,
          relationRows.map(({ row }) => text(row, "name")),
        ),
      );
      const primaryKeys = keysOf(primary, "table_name", "constraint_name", "column_name");
      const uniqueKeys = keysOf(unique, "table_name", "constraint_name", "column_name");
      const foreignKeys = foreignKeysOf(imported);
      const relations: Relation[] = relationRows.map(({ row, view }) => {
        const name = text(row, "name");
        return {
          name,
          kind: relationKind(row, view),
          comment: nullableText(row, "comment"),
          columns: columns.get(name) ?? [],
          primaryKey: primaryKeys.get(name)?.[0] ?? null,
          uniqueKeys: byName(uniqueKeys.get(name) ?? []),
          foreignKeys: byName(foreignKeys.get(name) ?? []),
          indexes: [],
        };
      });
      const routines = [
        ...functions.map((row) => routineOf(row, "function")),
        ...procedures.filter((row) => !flag(row, "is_builtin")).map((row) => routineOf(row, "procedure")),
      ];
      return {
        path,
        relations: byName(relations),
        routines: byName(routines),
        sequences: byName(sequences.map((row) => ({ name: text(row, "name") }))),
      };
    } catch (cause) {
      throw fail(cause);
    }
  }

  function qualifiedName(path: readonly string[], name: string): string {
    return [...path, name].map(quoteIdentifier).join(".");
  }

  async function definition(path: readonly string[], name: string): Promise<string> {
    const qualified = stringLiteral(qualifiedName(path, name));
    for (const kind of DDL_KINDS) {
      try {
        const [row] = await run(`SELECT GET_DDL('${kind}', ${qualified}) AS "ddl"`);
        const ddl = row === undefined ? "" : text(row, "ddl").trim();
        if (ddl !== "") return ddl.endsWith(";") ? ddl : `${ddl};`;
      } catch (cause) {
        if (codeOf(cause) !== OBJECT_NOT_FOUND) throw fail(cause);
      }
    }
    throw new DefinitionNotFoundError(path, name);
  }

  return { namespaces, describe, qualifiedName, definition };
}
