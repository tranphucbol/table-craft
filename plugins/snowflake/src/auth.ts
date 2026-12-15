import { createHash, createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { homeExpanded, PluginError, tlsFileMessage, tlsKeyIsEncrypted, tlsKeyMessage } from "@table-craft/plugin-api";
import type { ConnectionOptions } from "snowflake-sdk";
import type { SnowflakeConfig } from "./config.js";

/** The `authenticator` values of the Snowflake drivers. */
const KEY_PAIR_AUTHENTICATOR = "SNOWFLAKE_JWT";
const TOKEN_AUTHENTICATOR = "PROGRAMMATIC_ACCESS_TOKEN";
const PASSWORD_AUTHENTICATOR = "SNOWFLAKE";
const KEY_LABEL = "private key";
/** How Snowflake prints `RSA_PUBLIC_KEY_FP`: the SHA-256 of the DER public key, in base64. */
const FINGERPRINT_PREFIX = "SHA256:";

/** A key pair's private key, read from its file, and the fingerprint Snowflake compares. */
export interface KeyPair {
  readonly path: string;
  readonly pem: string;
  readonly fingerprint: string;
}

/** What `DESC USER` shows as `RSA_PUBLIC_KEY_FP` for the public half of `key`. */
export function publicKeyFingerprint(key: KeyObject): string {
  const der = createPublicKey(key).export({ type: "spki", format: "der" });
  return `${FINGERPRINT_PREFIX}${createHash("sha256").update(der).digest("base64")}`;
}

function missing(label: string): PluginError {
  return new PluginError("connectionFailed", `Enter the ${label}, or pick another Authentication.`);
}

/** Reads and opens the private key on each connect, so a replaced file takes effect (decision 072). */
export async function readKeyPair(config: SnowflakeConfig, home: string = homedir()): Promise<KeyPair> {
  if (config.privateKey === "") throw missing(KEY_LABEL);
  const path = homeExpanded(config.privateKey, home);
  let pem: string;
  try {
    pem = await readFile(path, "utf8");
  } catch (cause) {
    throw new PluginError("connectionFailed", tlsFileMessage(KEY_LABEL, config.privateKey, cause), { cause });
  }
  const encrypted = tlsKeyIsEncrypted(pem);
  if (encrypted && config.passphrase === "") {
    throw new PluginError(
      "connectionFailed",
      `The ${KEY_LABEL} ${config.privateKey} is encrypted. Enter its Key passphrase.`,
    );
  }
  try {
    const key = createPrivateKey(encrypted ? { key: pem, passphrase: config.passphrase } : pem);
    return {
      path,
      pem: key.export({ type: "pkcs8", format: "pem" }).toString(),
      fingerprint: publicKeyFingerprint(key),
    };
  } catch (cause) {
    throw new PluginError("connectionFailed", tlsKeyMessage(KEY_LABEL, config.privateKey, cause, encrypted), {
      cause,
    });
  }
}

/** The driver's sign-in options for the chosen Authentication; the key is already decrypted. */
export function credentials(config: SnowflakeConfig, keyPair: KeyPair | null): Partial<ConnectionOptions> {
  switch (config.authMode) {
    case "keyPair":
      if (keyPair === null) throw missing(KEY_LABEL);
      return { authenticator: KEY_PAIR_AUTHENTICATOR, privateKey: keyPair.pem };
    case "token":
      if (config.token === "") throw missing("access token");
      return { authenticator: TOKEN_AUTHENTICATOR, token: config.token };
    case "password":
      if (config.password === "") throw missing("password");
      return { authenticator: PASSWORD_AUTHENTICATOR, password: config.password };
  }
}
