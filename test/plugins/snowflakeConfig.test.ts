import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { pluginManifestSchema, serviceProblems } from "@table-craft/plugin-api";
import plugin from "@table-craft/plugin-snowflake";
import { credentials, publicKeyFingerprint, readKeyPair } from "@table-craft/plugin-snowflake/auth";
import { accountIdentifier, connectionSchema } from "@table-craft/plugin-snowflake/config";
import { connectFailure, errorPosition, statementFailure } from "@table-craft/plugin-snowflake/failures";

const MANIFEST = resolve(import.meta.dirname, "../../plugins/snowflake/table-craft-plugin.json");
const PASSPHRASE = "orange-kiln";

interface Keys {
  readonly directory: string;
  readonly plain: string;
  readonly encrypted: string;
  readonly fingerprint: string;
}

async function writeKeys(): Promise<Keys> {
  const directory = await mkdtemp(join(tmpdir(), "tc-snowflake-"));
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const plain = join(directory, "rsa_key.p8");
  const encrypted = join(directory, "rsa_key_encrypted.p8");
  await writeFile(plain, privateKey.export({ type: "pkcs8", format: "pem" }));
  await writeFile(
    encrypted,
    privateKey.export({ type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: PASSPHRASE }),
  );
  return { directory, plain, encrypted, fingerprint: publicKeyFingerprint(privateKey) };
}

function config(fields: Record<string, unknown>) {
  return connectionSchema.parse({ account: "shopco-prod", user: "MAI_TRAN", ...fields });
}

function driverError(code: number | string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("Snowflake config", () => {
  let keys: Keys;

  beforeAll(async () => {
    keys = await writeKeys();
  });

  it("givenManifest_whenParsed_thenMatchesPluginCapabilitiesAndServices", () => {
    const manifest = pluginManifestSchema.parse(JSON.parse(readFileSync(MANIFEST, "utf8")));
    expect(manifest.capabilities).toEqual([...plugin.capabilities]);
    expect(serviceProblems(plugin.capabilities, plugin)).toEqual([]);
  });

  it("givenSnowsightAddress_whenParsed_thenOrgAndAccountOrLocator", () => {
    expect(accountIdentifier("https://app.snowflake.com/shopco/prod/#/homepage")).toBe("shopco-prod");
    expect(accountIdentifier("app.snowflake.com/eu-central-1/xy12345/worksheets")).toBe("xy12345.eu-central-1");
    expect(accountIdentifier("https://app.snowflake.com/us-east-2.aws/xy12345/")).toBe("xy12345.us-east-2.aws");
    expect(accountIdentifier("https://app.snowflake.com/us-west-2/xy12345")).toBe("xy12345");
  });

  it("givenAccountUrl_whenParsed_thenAccountIdentifierOnly", () => {
    expect(accountIdentifier("https://shopco-prod.snowflakecomputing.com/console/login#/")).toBe("shopco-prod");
    expect(accountIdentifier(" xy12345.us-east-1.snowflakecomputing.com ")).toBe("xy12345.us-east-1");
    expect(accountIdentifier("shopco-prod.privatelink.snowflakecomputing.cn")).toBe("shopco-prod.privatelink");
    expect(config({ account: "shopco-prod" }).account).toBe("shopco-prod");
  });

  it("givenNoAuthMode_whenParsed_thenKeyPairAndTableCraftQueryTag", () => {
    expect(config({})).toMatchObject({ authMode: "keyPair", queryTag: "TableCraft", schema: "" });
  });

  it("givenPlainKey_whenRead_thenPkcs8PemAndFingerprint", async () => {
    const pair = await readKeyPair(config({ privateKey: keys.plain }));
    expect(pair.pem).toMatch(/^-----BEGIN PRIVATE KEY-----/u);
    expect(pair.fingerprint).toBe(keys.fingerprint);
    expect(pair.fingerprint).toMatch(/^SHA256:[A-Za-z0-9+/]{43}=$/u);
    expect(credentials(config({ privateKey: keys.plain }), pair)).toEqual({
      authenticator: "SNOWFLAKE_JWT",
      privateKey: pair.pem,
    });
  });

  it("givenEncryptedKeyWithPassphrase_whenRead_thenDecryptedOnce", async () => {
    const pair = await readKeyPair(config({ privateKey: keys.encrypted, passphrase: PASSPHRASE }));
    expect(pair.pem).toMatch(/^-----BEGIN PRIVATE KEY-----/u);
    expect(pair.fingerprint).toBe(keys.fingerprint);
  });

  it("givenEncryptedKeyWithoutPassphrase_whenRead_thenAsksForKeyPassphrase", async () => {
    await expect(readKeyPair(config({ privateKey: keys.encrypted }))).rejects.toThrow(
      /is encrypted\. Enter its Key passphrase\./u,
    );
  });

  it("givenKeyInHome_whenRead_thenTildeExpanded", async () => {
    const pair = await readKeyPair(config({ privateKey: "~/rsa_key.p8" }), keys.directory);
    expect(pair.path).toBe(keys.plain);
  });

  it("givenTokenModeWithoutToken_whenCredentials_thenNamesTheField", () => {
    expect(() => credentials(config({ authMode: "token" }), null)).toThrow(
      "Enter the access token, or pick another Authentication.",
    );
    expect(credentials(config({ authMode: "token", token: "pat" }), null)).toEqual({
      authenticator: "PROGRAMMATIC_ACCESS_TOKEN",
      token: "pat",
    });
  });

  it("givenJwtRefused_whenConnectFails_thenMessageShowsFingerprintToCompare", () => {
    const failure = connectFailure(driverError(390144, "JWT token is invalid."), config({}), "SHA256:abc=");
    expect(failure.code).toBe("connectionFailed");
    expect(failure.message).toBe(
      "Snowflake refused the key for MAI_TRAN. Its fingerprint is SHA256:abc=. Compare it with RSA_PUBLIC_KEY_FP in DESC USER MAI_TRAN.",
    );
  });

  it("givenMfaRequired_whenConnectFails_thenSuggestsKeyPairOrToken", () => {
    const failure = connectFailure(
      driverError(390197, "Multi-factor authentication is required for this account."),
      config({ authMode: "password", password: "x" }),
      null,
    );
    expect(failure.message).toBe(
      "MAI_TRAN must sign in with MFA. Switch Authentication to Key pair or Programmatic access token.",
    );
  });

  it("givenTokenWithoutNetworkPolicy_whenConnectFails_thenSaysPolicyOrKeyPair", () => {
    const failure = connectFailure(
      new Error("Fail : Network policy is required. [a09d14f9-72ba-4cf6-8fcf-209479f271be]"),
      config({ authMode: "token", token: "x" }),
      null,
    );
    expect(failure.message).toBe(
      "Snowflake takes an access token for MAI_TRAN only under a network policy. Ask an administrator to add one, or switch Authentication to Key pair.",
    );
  });

  it("givenUnknownAccount_whenConnectFails_thenNamesTheHost", () => {
    const failure = connectFailure(
      Object.assign(new Error("Request failed"), { code: 401001, cause: { code: "ENOTFOUND" } }),
      config({ account: "shopco-prd" }),
      null,
    );
    expect(failure.message).toBe(
      "No Snowflake account answers at shopco-prd.snowflakecomputing.com. Copy Account identifier from Account details in Snowsight, or paste the Snowsight address.",
    );
  });

  it("givenRoleNotGranted_whenConnectFails_thenSaysClearRole", () => {
    const failure = connectFailure(
      driverError(390189, "Role 'SYSADMIN' specified in the connect string is not granted to this user."),
      config({ role: "SYSADMIN" }),
      null,
    );
    expect(failure.message).toBe(
      "MAI_TRAN has no role SYSADMIN. Clear Role to use the user's default role, or pick one the user has.",
    );
  });

  it("givenStatementOutcomes_whenFailed_thenCodedForTheConsole", () => {
    const running = { cancelRequested: false };
    expect(statementFailure(driverError("000606", "No active warehouse selected"), running).message).toBe(
      "No warehouse is set for this console. Pick one in the toolbar, or run USE WAREHOUSE with its name.",
    );
    expect(statementFailure(driverError(604, "SQL execution canceled"), running).code).toBe("cancelled");
    expect(statementFailure(driverError(630, "Statement reached its statement timeout"), running).code).toBe(
      "timedOut",
    );
    expect(statementFailure(driverError(390112, "Session expired"), running).code).toBe("connectionLost");
  });

  it("givenCompileError_whenFailed_thenOneBasedPosition", () => {
    const message = "SQL compilation error:\nsyntax error line 2 at position 7 unexpected 'FORM'.";
    expect(errorPosition(message)).toEqual({ line: 2, column: 8 });
    expect(statementFailure(driverError("001003", message), { cancelRequested: false }).position).toEqual({
      line: 2,
      column: 8,
    });
  });
});
