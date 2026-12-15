import type * as SnowflakeApi from "snowflake-sdk";

export type SnowflakeDriver = typeof SnowflakeApi;

/**
 * The driver probes the AWS, GCP and Azure metadata endpoints when its telemetry module loads, and
 * tries a native `minicore` binary the bundle does not carry; both only feed the driver's own
 * telemetry, so they are off before the first import.
 */
const QUIET_ENVIRONMENT: Readonly<Record<string, string>> = {
  SNOWFLAKE_DISABLE_PLATFORM_DETECTION: "true",
  SNOWFLAKE_DISABLE_MINICORE: "true",
};

let loading: Promise<SnowflakeDriver> | null = null;

/** The only module that loads `snowflake-sdk` at run time, on the first connect (decision 178). */
export function loadDriver(): Promise<SnowflakeDriver> {
  for (const [name, value] of Object.entries(QUIET_ENVIRONMENT)) process.env[name] ??= value;
  loading ??= import("snowflake-sdk")
    .then((module) => {
      const driver: SnowflakeDriver = "default" in module ? module.default : module;
      driver.configure({ logLevel: "OFF", disableOCSPChecks: true });
      return driver;
    })
    .catch((cause: unknown) => {
      loading = null;
      throw cause;
    });
  return loading;
}
