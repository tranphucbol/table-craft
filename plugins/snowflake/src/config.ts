import { z } from "@table-craft/plugin-api";

export const AUTH_MODES = ["keyPair", "token", "password"] as const;

export type AuthMode = (typeof AUTH_MODES)[number];

export const DEFAULT_QUERY_TAG = "TableCraft";

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//iu;
/** Everything after the host: a path, a query or a fragment. */
const AFTER_HOST = /[/?#].*$/u;
/** The public and China domains, with or without the privatelink part before them. */
const SNOWFLAKE_DOMAIN = /\.snowflakecomputing\.(?:com|cn)$/iu;
/** Snowsight's own address names the account in its first two path parts, not in the host. */
const SNOWSIGHT_URL = /^app\.snowflake\.com\/([^/?#]+)\/([^/?#]+)/iu;
/** A first path part that is a region (`us-east-2.aws`, `eu-central-1`) makes the second a locator. */
const SNOWSIGHT_REGION = /^[a-z]+(?:-[a-z]+)+-\d+(?:\.[a-z]+)?$/iu;
/** The locator alone names an account in this region, the one Snowflake started in. */
const DEFAULT_REGION = "us-west-2";

/**
 * The account part of what a user pastes into Account: `myorg-myaccount`, a locator such as
 * `xy12345.us-east-1`, the account URL, or the Snowsight address
 * (`app.snowflake.com/myorg/myaccount/…`, or `app.snowflake.com/<region>/<locator>/…`).
 */
export function accountIdentifier(input: string): string {
  const bare = input.trim().replace(URL_SCHEME, "");
  const snowsight = SNOWSIGHT_URL.exec(bare);
  if (snowsight !== null) {
    const [, first = "", second = ""] = snowsight;
    if (!SNOWSIGHT_REGION.test(first)) return `${first}-${second}`;
    return first.toLowerCase() === DEFAULT_REGION ? second : `${second}.${first}`;
  }
  return bare.replace(AFTER_HOST, "").replace(SNOWFLAKE_DOMAIN, "");
}

/** The host the driver talks to for `account`, as messages name it. */
export function accountHost(account: string): string {
  return `${account}.snowflakecomputing.com`;
}

const optionalText = z
  .string()
  .default("")
  .transform((value) => value.trim());

export const connectionSchema = z.strictObject({
  account: z.string().trim().min(1).transform(accountIdentifier),
  user: z.string().trim().min(1),
  authMode: z.enum(AUTH_MODES).default("keyPair"),
  privateKey: optionalText,
  passphrase: z.string().default(""),
  token: z.string().default(""),
  password: z.string().default(""),
  warehouse: optionalText,
  role: optionalText,
  database: optionalText,
  schema: optionalText,
  queryTag: z.string().default(DEFAULT_QUERY_TAG),
});

export type SnowflakeConfig = z.infer<typeof connectionSchema>;
