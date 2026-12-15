/**
 * One setting of a session that decides what its statements may do and where they run, other
 * than its namespace, such as Snowflake's role and warehouse (decision 179).
 */
export interface SessionSetting {
  /** Stable within the plugin, such as `warehouse`; `SessionContext.options` and `set` take it. */
  readonly key: string;
  /** What the console's picker is called, such as `Warehouse`. */
  readonly label: string;
  /** The value the session holds now; null when none is set. */
  readonly current: string | null;
}

/** A value `SessionContext.set` accepts for one setting. */
export interface SessionOption {
  readonly value: string;
  /** One short line beside the value, such as `X-Small, suspended`; null for none. */
  readonly detail: string | null;
}

/** The `sessionContext` service (decision 179): the settings a console shows as pickers. */
export interface SessionContext {
  /** Every setting, in picker order, with what the session holds now. The host calls it only while nothing runs. */
  settings(): Promise<readonly SessionSetting[]>;
  /** The values `key` may take for this session's user, in display order. */
  options(key: string): Promise<readonly SessionOption[]>;
  /**
   * Gives this session `value` for `key`, and nothing else; rejects with `statementFailed` saying
   * what to pick instead when the server refuses it. Never opens or ends a transaction.
   */
  set(key: string, value: string): Promise<void>;
}
