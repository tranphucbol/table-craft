import type { Connection, ConnectionOptions, RowStatement } from "snowflake-sdk";
import {
  PluginError,
  type CancelReach,
  type ConnectOptions,
  type ExecuteOptions,
  type ExecuteResult,
  type ExplainedPlan,
  type ExplainOptions,
  type ParameterValue,
  type PluginSession,
  type Row,
  type ServerTimeout,
  type TransactionMode,
  type Transactions,
} from "@table-craft/plugin-api";
import { transactionEffect } from "@table-craft/plugin-api/sql";
import { credentials, readKeyPair, type KeyPair } from "./auth.js";
import type { SnowflakeConfig } from "./config.js";
import { loadDriver } from "./driver.js";
import { explainStatement, readPlan } from "./explain.js";
import { connectFailure, LOST_MESSAGE, messageOf, statementFailure } from "./failures.js";
import { scalarText, snowflakeIntrospector, type ShowRow } from "./introspect.js";
import { DIALECT, language, type SnowflakeCapability } from "./language.js";
import { snowflakeContext } from "./sessionContext.js";
import { columnReader, FETCH_AS_STRING, OUTPUT_FORMATS, type ColumnReader } from "./values.js";

const CANCEL_REACH: CancelReach = { method: "SYSTEM$CANCEL_QUERY", reaches: "statement" };

/**
 * Snowflake stops a statement past `STATEMENT_TIMEOUT_IN_SECONDS` while its warehouse works on it;
 * the result's chunks are then read from cloud storage, outside the limit.
 */
export const SNOWFLAKE_SERVER_TIMEOUT: ServerTimeout = {
  setting: "STATEMENT_TIMEOUT_IN_SECONDS",
  covers: "all",
  counts: "serverWork",
};

const BEGIN_SQL = "BEGIN";
const COMMIT_SQL = "COMMIT";
const ROLLBACK_SQL = "ROLLBACK";
const VERSION_SQL = "SELECT CURRENT_VERSION()";
const PING_SQL = "SELECT 1";
const READ_TIMEOUT_SQL = "SHOW PARAMETERS LIKE 'STATEMENT_TIMEOUT_IN_SECONDS' IN SESSION";
const MS_PER_SECOND = 1000;

const BUSY_MESSAGE = "Another statement is still running in this session.";
const OPEN_TRANSACTION_MESSAGE = "A transaction is open; commit or roll it back before switching to auto-commit.";
const READ_ONLY_REFUSED_MESSAGE =
  "This session is read-only, so the statement was not sent. Turn off Read-only on the data source to change data or schema.";
const READ_ONLY_KINDS: ReadonlySet<string> = new Set(["write", "ddl"]);

const NO_ROWS: AsyncIterable<Row> = {
  [Symbol.asyncIterator]: () => ({ next: () => Promise.resolve({ done: true, value: undefined }) }),
};

/** The statement running now, until its rows are read or abandoned. */
interface Running {
  cancelRequested: boolean;
  statement: RowStatement | null;
}

function outputFormatsSql(): string {
  const settings = Object.entries(OUTPUT_FORMATS).map(([name, format]) => `${name} = '${format}'`);
  return `ALTER SESSION SET ${settings.join(", ")}`;
}

function optional(value: string): string | undefined {
  return value === "" ? undefined : value;
}

/**
 * `connect` with its callback: in snowflake-sdk 3.5 `connectAsync` resolves even when the login
 * request fails, handing that error only to a callback, and the next statement then reports a
 * terminated connection instead of the reason.
 */
function connected(connection: Connection): Promise<void> {
  return new Promise((resolve, reject) => {
    connection.connect((error) => {
      if (error === undefined || error === null) resolve();
      else reject(error);
    });
  });
}

export async function openSession(config: SnowflakeConfig, options: ConnectOptions): Promise<SnowflakeSession> {
  const driver = await loadDriver();
  const keyPair: KeyPair | null = config.authMode === "keyPair" ? await readKeyPair(config) : null;
  const connectionOptions: ConnectionOptions = {
    account: config.account,
    username: config.user,
    ...credentials(config, keyPair),
    warehouse: optional(config.warehouse),
    role: optional(config.role),
    database: optional(config.database),
    schema: optional(config.schema),
    queryTag: optional(config.queryTag),
    rowMode: "array",
    clientSessionKeepAlive: false,
  };
  const connection = driver.createConnection(connectionOptions);
  try {
    await connected(connection);
  } catch (cause) {
    throw connectFailure(cause, config, keyPair?.fingerprint ?? null);
  }
  const session = new SnowflakeSession(connection, options.readOnly);
  try {
    await session.prepare();
  } catch (cause) {
    await session.close();
    throw connectFailure(cause, config, null);
  }
  return session;
}

/** Runs `sql` to its end and hands back every row; for the plugin's own short statements. */
function runAll<T>(connection: Connection, sql: string, rowMode: "array" | "object"): Promise<T[]> {
  return new Promise((resolve, reject) => {
    connection.execute({
      sqlText: sql,
      rowMode,
      fetchAsString: FETCH_AS_STRING,
      complete: (error, _statement, rows) => {
        if (error) reject(error);
        else resolve((rows ?? []) as T[]);
      },
    });
  });
}

export class SnowflakeSession implements PluginSession<SnowflakeCapability> {
  serverVersion = "";
  readonly serverBrand = "snowflake";
  readonly services;

  readonly #connection: Connection;
  readonly #readOnly: boolean;
  #mode: TransactionMode = "auto";
  #open = false;
  #running: Running | null = null;
  /** Rows of the last statement still being read; a new statement abandons them first. */
  #reading: Running | null = null;
  #ownTimeoutSeconds: number | null = null;
  #appliedTimeoutSeconds: number | null = null;
  #closed = false;

  constructor(connection: Connection, readOnly: boolean) {
    this.#connection = connection;
    this.#readOnly = readOnly;
    const show = (sql: string): Promise<ShowRow[]> => this.#internal<ShowRow>(sql, "object");
    const catalog = snowflakeIntrospector(show);
    const own = (): SnowflakeSession => this;
    const transactions: Transactions = {
      setMode: (mode) => this.#setMode(mode),
      commit: () => this.#endTransaction(COMMIT_SQL),
      rollback: () => this.#endTransaction(ROLLBACK_SQL),
      get mode() {
        return own().#mode;
      },
      get open() {
        return own().#open;
      },
    };
    this.services = {
      cancel: { cancel: () => this.#cancel(), reach: CANCEL_REACH },
      schemaTree: catalog,
      ddl: catalog,
      transactions,
      explain: { explain: (sql: string, options: ExplainOptions) => this.#explain(sql, options) },
      currentNamespace: { current: () => this.#currentNamespace() },
      keepAlive: { ping: () => this.#ping() },
      serverTimeout: { limit: SNOWFLAKE_SERVER_TIMEOUT },
      sessionContext: snowflakeContext(show),
    } as const;
  }

  /** Fixes the output formats the value readers expect and reads the server's version. */
  async prepare(): Promise<void> {
    await runAll(this.#connection, outputFormatsSql(), "array");
    const [row] = await runAll<unknown[]>(this.#connection, VERSION_SQL, "array");
    this.serverVersion = scalarText(row?.[0]);
  }

  async execute(
    sql: string,
    params: readonly ParameterValue[] = [],
    options: ExecuteOptions = {},
  ): Promise<ExecuteResult> {
    this.#abandonReading();
    if (this.#running !== null) throw new PluginError("sessionBusy", BUSY_MESSAGE);
    if (this.#closed) throw new PluginError("connectionLost", LOST_MESSAGE);
    const kind = language.classify(sql).kind;
    if (this.#readOnly && READ_ONLY_KINDS.has(kind))
      throw new PluginError("statementFailed", READ_ONLY_REFUSED_MESSAGE);
    const running: Running = { cancelRequested: false, statement: null };
    this.#running = running;
    const effect = transactionEffect(sql, DIALECT);
    try {
      await this.#applyTimeout(options.serverTimeoutMs);
      if (effect === null && !this.#open && this.#mode === "manual" && kind !== "ddl") {
        await runAll(this.#connection, BEGIN_SQL, "array");
        this.#open = true;
      }
      const statement = await this.#start(sql, params, running);
      if (effect === "begin") this.#open = true;
      // Snowflake commits an open transaction before any DDL, and runs the DDL in its own.
      if (effect === "end" || kind === "ddl") this.#open = false;
      return this.#result(statement, running, options, kind);
    } catch (cause) {
      if (effect === "end") this.#open = false;
      if (this.#running === running) this.#running = null;
      throw statementFailure(cause, running);
    }
  }

  /** Sends `sql` and waits for Snowflake to finish it; its rows stay on the server until read. */
  #start(sql: string, params: readonly ParameterValue[], running: Running): Promise<RowStatement> {
    return new Promise((resolve, reject) => {
      const statement = this.#connection.execute({
        sqlText: sql,
        binds: params.length === 0 ? undefined : [...params],
        streamResult: true,
        fetchAsString: FETCH_AS_STRING,
        rowMode: "array",
        complete: (error, done) => {
          if (error) reject(error);
          else resolve(done);
        },
      });
      running.statement = statement;
      if (running.cancelRequested) statement.cancel(() => undefined);
    });
  }

  #result(statement: RowStatement, running: Running, options: ExecuteOptions, kind: string): ExecuteResult {
    const updated = statement.getNumUpdatedRows();
    const shapes = statement.getColumns() ?? [];
    if (kind === "write" && typeof updated === "number") {
      this.#running = null;
      return { columns: [], rows: NO_ROWS, rowsAffected: updated };
    }
    if (shapes.length === 0 || kind === "transaction") {
      this.#running = null;
      return { columns: [], rows: NO_ROWS, rowsAffected: null };
    }
    const readers: ColumnReader[] = shapes.map((shape) => columnReader(shape));
    const fullBytes = options.fullBytes === true;
    const stream = statement.streamRows();
    this.#reading = running;
    const finish = (): void => {
      if (this.#reading === running) this.#reading = null;
      if (this.#running === running) this.#running = null;
    };
    const failure = (cause: unknown): PluginError => statementFailure(cause, running);
    async function* rows(): AsyncGenerator<Row> {
      try {
        for await (const raw of stream as AsyncIterable<readonly unknown[]>) {
          yield readers.map((reader, index) => reader.read(raw[index], fullBytes));
        }
      } catch (cause) {
        throw failure(cause);
      } finally {
        stream.destroy();
        finish();
      }
    }
    return { columns: readers.map((reader) => reader.column), rows: rows(), rowsAffected: null };
  }

  /** The host closes a result's rows before the next statement; this covers one left unread. */
  #abandonReading(): void {
    const reading = this.#reading;
    if (reading === null) return;
    this.#reading = null;
    if (this.#running === reading) this.#running = null;
  }

  /**
   * The plugin's own read. It does not claim the session: the introspector sends its `SHOW`
   * commands side by side, and each is its own request on the one connection.
   */
  async #internal<T>(sql: string, rowMode: "array" | "object"): Promise<T[]> {
    this.#abandonReading();
    if (this.#running !== null) throw new PluginError("sessionBusy", BUSY_MESSAGE);
    try {
      return await runAll<T>(this.#connection, sql, rowMode);
    } catch (cause) {
      throw statementFailure(cause, { cancelRequested: false });
    }
  }

  async #currentNamespace(): Promise<readonly string[] | null> {
    const [row] = await this.#internal<unknown[]>("SELECT CURRENT_DATABASE(), CURRENT_SCHEMA()", "array");
    const [database, schema] = row ?? [];
    if (typeof database !== "string") return null;
    return typeof schema === "string" ? [database, schema] : [database];
  }

  async #ping(): Promise<void> {
    try {
      await runAll(this.#connection, PING_SQL, "array");
    } catch (cause) {
      throw new PluginError("connectionLost", messageOf(cause), { cause });
    }
  }

  /**
   * Sets `STATEMENT_TIMEOUT_IN_SECONDS` to `requested`, never above the session's own, or puts the
   * own back when nothing is requested; sends nothing when the value would not change (decision 129).
   */
  async #applyTimeout(requestedMs: number | undefined): Promise<void> {
    if (requestedMs === undefined && this.#appliedTimeoutSeconds === null) return;
    if (this.#ownTimeoutSeconds === null) {
      const [shown] = await runAll<ShowRow>(this.#connection, READ_TIMEOUT_SQL, "object");
      this.#ownTimeoutSeconds = Number(shown?.value ?? 0) || 0;
    }
    const own = this.#ownTimeoutSeconds;
    const requested = requestedMs === undefined ? undefined : Math.max(1, Math.ceil(requestedMs / MS_PER_SECOND));
    const want = requested === undefined ? own : own === 0 ? requested : Math.min(own, requested);
    if (want === this.#appliedTimeoutSeconds) return;
    await runAll(this.#connection, `ALTER SESSION SET STATEMENT_TIMEOUT_IN_SECONDS = ${String(want)}`, "array");
    this.#appliedTimeoutSeconds = want;
  }

  async #cancel(): Promise<void> {
    const running = this.#running;
    if (running === null) return;
    running.cancelRequested = true;
    const statement = running.statement;
    if (statement === null) return;
    await new Promise<void>((resolve) => {
      statement.cancel(() => resolve());
    });
  }

  async #setMode(mode: TransactionMode): Promise<void> {
    if (mode === "auto" && this.#open) throw new PluginError("statementFailed", OPEN_TRANSACTION_MESSAGE);
    this.#mode = mode;
    return Promise.resolve();
  }

  async #endTransaction(sql: string): Promise<void> {
    if (!this.#open) return;
    this.#abandonReading();
    if (this.#running !== null) throw new PluginError("sessionBusy", BUSY_MESSAGE);
    try {
      await runAll(this.#connection, sql, "array");
    } catch (cause) {
      throw new PluginError("statementFailed", messageOf(cause), { cause });
    } finally {
      this.#open = false;
    }
  }

  async #explain(sql: string, options: ExplainOptions): Promise<ExplainedPlan> {
    const verdict = language.services.explain.explainable(sql, options);
    if (!verdict.ok) throw new PluginError("explainUnsupported", verdict.reason);
    const statement = explainStatement(sql);
    const [row] = await this.#internal<unknown[]>(statement, "array");
    return readPlan(scalarText(row?.[0]), statement);
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    const running = this.#running;
    if (running?.statement) await new Promise<void>((resolve) => running.statement?.cancel(() => resolve()));
    await new Promise<void>((resolve) => {
      this.#connection.destroy(() => resolve());
    });
  }
}
