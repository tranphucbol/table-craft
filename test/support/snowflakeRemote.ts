import { dotEnv } from "../db/tidbTarget.js";
import { SNOWFLAKE_ENV_PREFIX } from "./databases.js";

/**
 * Puts the Snowflake account of the checkout's `.env` into the environment the suites' workers
 * inherit: Vitest runs under Node, which does not load `.env` by itself.
 */
export function setup(): void {
  for (const [key, value] of Object.entries(dotEnv(SNOWFLAKE_ENV_PREFIX))) {
    if (value !== "" && (process.env[key] ?? "") === "") process.env[key] = value;
  }
}
