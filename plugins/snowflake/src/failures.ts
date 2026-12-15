import { PluginError, type ErrorPosition } from "@table-craft/plugin-api";
import { accountHost, type SnowflakeConfig } from "./config.js";

/**
 * Snowflake's error codes, from its documentation and what the server and `snowflake-sdk` return:
 * the 39xxxx are sign-in refusals, the 0006xx statement outcomes, the 40xxxx the driver's own.
 */
export const ERROR_CODES = {
  wrongPassword: "390100",
  sessionExpired: "390112",
  jwtInvalid: "390144",
  roleNotGranted: "390189",
  databaseNotFound: "390201",
  noWarehouse: "000606",
  cancelled: "000604",
  timedOut: "000630",
  couldNotConnect: "401001",
  responseFailure: "401002",
  disconnected: "407002",
} as const;

/** What the server answers for an account name nobody owns. */
const ACCOUNT_STATUSES: ReadonlySet<number> = new Set([403, 404]);
const UNKNOWN_HOST_CODES: ReadonlySet<string> = new Set(["ENOTFOUND", "EAI_AGAIN"]);
const MFA_REQUIRED = /multi-factor|\bMFA\b|\bDuo\b/iu;
/** Snowflake takes a programmatic access token only from a user under a network policy, by default. */
const NETWORK_POLICY_REQUIRED = /network policy is required/iu;
/** `syntax error line 3 at position 7 unexpected 'FORM'.`; the position counts from 0. */
const ERROR_LOCATION = /\bline (\d+) at position (\d+)\b/u;
const LOST_CODES: ReadonlySet<string> = new Set([ERROR_CODES.sessionExpired, ERROR_CODES.disconnected]);

export const NO_WAREHOUSE_MESSAGE =
  "No warehouse is set for this console. Pick one in the toolbar, or run USE WAREHOUSE with its name.";
export const CANCELLED_MESSAGE = "The statement was cancelled.";
export const TIMED_OUT_MESSAGE = "The statement ran past STATEMENT_TIMEOUT_IN_SECONDS, so Snowflake stopped it.";
export const LOST_MESSAGE = "The Snowflake session ended. Run the statement again to reconnect.";

interface DriverError {
  readonly message: string;
  readonly code: string | null;
  readonly status: number | null;
  readonly systemCode: string | null;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
}

function driverError(cause: unknown): DriverError {
  const code = field(cause, "code");
  const response = field(cause, "response");
  const status = field(response, "statusCode") ?? field(response, "status");
  const inner = field(cause, "cause");
  const systemCode = field(inner, "code") ?? field(cause, "errno");
  return {
    message: cause instanceof Error ? cause.message : String(cause),
    code: typeof code === "number" || typeof code === "string" ? String(code).padStart(6, "0") : null,
    status: typeof status === "number" ? status : null,
    systemCode: typeof systemCode === "string" ? systemCode : null,
  };
}

export function messageOf(cause: unknown): string {
  return driverError(cause).message;
}

export function codeOf(cause: unknown): string | null {
  return driverError(cause).code;
}

/** What the user can do about a refused sign-in, named with the fields of the form. */
export function connectFailure(cause: unknown, config: SnowflakeConfig, fingerprint: string | null): PluginError {
  if (cause instanceof PluginError) return cause;
  const error = driverError(cause);
  const fail = (message: string): PluginError => new PluginError("connectionFailed", message, { cause });
  const { user } = config;
  if (error.code === ERROR_CODES.jwtInvalid && fingerprint !== null) {
    return fail(
      `Snowflake refused the key for ${user}. Its fingerprint is ${fingerprint}. Compare it with RSA_PUBLIC_KEY_FP in DESC USER ${user}.`,
    );
  }
  if (MFA_REQUIRED.test(error.message)) {
    return fail(`${user} must sign in with MFA. Switch Authentication to Key pair or Programmatic access token.`);
  }
  if (config.authMode === "token" && NETWORK_POLICY_REQUIRED.test(error.message)) {
    return fail(
      `Snowflake takes an access token for ${user} only under a network policy. Ask an administrator to add one, or switch Authentication to Key pair.`,
    );
  }
  if (error.code === ERROR_CODES.roleNotGranted) {
    return fail(
      `${user} has no role ${config.role}. Clear Role to use the user's default role, or pick one the user has.`,
    );
  }
  if (error.code === ERROR_CODES.databaseNotFound && config.database !== "") {
    return fail(
      `Database ${config.database} does not exist, or ${user}'s role cannot see it. Clear Database or check its name.`,
    );
  }
  const unknownHost = [error.systemCode, error.code].some((code) => code !== null && UNKNOWN_HOST_CODES.has(code));
  const unknownAccount = error.status !== null && ACCOUNT_STATUSES.has(error.status);
  if (unknownHost || unknownAccount) {
    return fail(
      `No Snowflake account answers at ${accountHost(config.account)}. Copy Account identifier from Account details in Snowsight, or paste the Snowsight address.`,
    );
  }
  return fail(error.message);
}

/** Where Snowflake located a compile error, as the host's 1-based line and column. */
export function errorPosition(message: string): ErrorPosition | undefined {
  const match = ERROR_LOCATION.exec(message);
  if (match === null) return undefined;
  return { line: Number(match[1]), column: Number(match[2]) + 1 };
}

/** A failed statement, said so the console can react: cancelled, timed out, lost or plain. */
export function statementFailure(cause: unknown, options: { readonly cancelRequested: boolean }): PluginError {
  if (cause instanceof PluginError) return cause;
  const error = driverError(cause);
  if (error.code === ERROR_CODES.cancelled || (options.cancelRequested && error.code === null)) {
    return new PluginError("cancelled", CANCELLED_MESSAGE, { cause });
  }
  if (error.code === ERROR_CODES.timedOut) return new PluginError("timedOut", TIMED_OUT_MESSAGE, { cause });
  if (error.code === ERROR_CODES.noWarehouse)
    return new PluginError("statementFailed", NO_WAREHOUSE_MESSAGE, { cause });
  if (error.code !== null && LOST_CODES.has(error.code)) {
    return new PluginError("connectionLost", LOST_MESSAGE, { cause });
  }
  const position = errorPosition(error.message);
  return new PluginError("statementFailed", error.message, position === undefined ? { cause } : { cause, position });
}
