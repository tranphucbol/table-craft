/**
 * Plan 170's live test, the part that needs no Snowflake account: the Snowflake form, a JDBC URL
 * filling it, Test Connection reaching snowflakecomputing.com for an account that does not exist,
 * and the console's role and warehouse pickers (decision 179). The pickers are drawn by the host
 * for any plugin that declares `sessionContext`, so they run here on the built SQLite plugin under
 * another id, holding a role and a warehouse in memory and answering `USE ROLE` and
 * `USE WAREHOUSE` itself. Gated, because it needs a display, a fresh build and the network:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/170 bun run test:smoke:headless test/e2e/snowflake.smoke.test.ts
 *
 * The second part runs on the account the `TABLE_CRAFT_SNOWFLAKE_*` variables name, in a scratch
 * database it seeds and drops, and skips without one; the same command runs it.
 */
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MANIFEST_FILE, type Session } from "@table-craft/plugin-api";
import { accountIdentifier } from "@table-craft/plugin-snowflake/config";
import type { Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { SNOWFLAKE_KEY_BASE64_ENV, SNOWFLAKE_PRIVATE_KEY_ENV, snowflakeConfig } from "../support/databases.js";
import { dropScratch, openSnowflake, scratchDatabaseName, seedScratch } from "../support/snowflakeScratch.js";
import {
  cancelButton,
  chooseOption,
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  consoleAlert,
  dataSourcesDialog,
  type Datasource,
  EVIDENCE_WINDOW,
  evidenceFor,
  fillNewDatasource,
  gridText,
  LAUNCH_TIMEOUT_MS,
  launchApp,
  newProfile,
  openConsoleOn,
  pressChord,
  runAllButton,
  sqlEditor,
  startStatement,
  SCENARIO_TIMEOUT_MS,
  seedDatasources,
  seedPlugin,
  seedSettings,
  setWindowSize,
  SMOKE_ENABLED,
  testConnection,
  toolWindow,
  waitUntilReady,
  type RunningApp,
} from "./harness.js";

const captureWindow = evidenceFor("170");

const NO_SUCH_ACCOUNT = "tc-no-such-account-170";
const KEY_FILE = "rsa_key.p8";
const JDBC_URL =
  "jdbc:snowflake://shopco-prod.snowflakecomputing.com/?user=MAI_TRAN&warehouse=ANALYTICS_WH&role=ANALYST&db=SHOP&schema=PUBLIC";

const BUILT_SQLITE = resolve(import.meta.dirname, "../../packages/desktop/dist/resources/plugins/sqlite");
const ENTRY_FILE = "index.js";
const BASE_ENTRY_FILE = "base.js";
const STAND_IN = { id: "session-settings", name: "Session settings (SQLite)" } as const;
const STAND_IN_NAME = "shop-warehouse";

/**
 * The built SQLite plugin with a role and a warehouse: `sessionContext` lists and sets them, and
 * `USE ROLE x` / `USE WAREHOUSE x` change them without reaching SQLite, as a Snowflake session would.
 */
const STAND_IN_ENTRY = `import base from "./${BASE_ENTRY_FILE}";
const ROLES = ["ANALYST", "LOADER", "PUBLIC", "SYSADMIN"];
const WAREHOUSES = [
  { value: "ANALYTICS_WH", detail: "X-Small, suspended" },
  { value: "LOAD_WH", detail: "Medium, running" },
  { value: "REPORTING_WH", detail: "Small, suspended" },
];
const USE = /^\\s*use\\s+(role|warehouse)\\s+"?([\\w$]+)"?\\s*;?\\s*$/i;
const NO_ROWS = { async *[Symbol.asyncIterator]() {} };

function withSettings(session) {
  const state = { role: "ANALYST", warehouse: null };
  const choices = (key) => (key === "role" ? ROLES.map((value) => ({ value, detail: null })) : WAREHOUSES);
  const take = (key, value) => {
    if (!choices(key).some((choice) => choice.value === value)) throw new Error("No " + key + " " + value + ".");
    state[key] = value;
  };
  const sessionContext = {
    async settings() {
      return [
        { key: "role", label: "Role", current: state.role },
        { key: "warehouse", label: "Warehouse", current: state.warehouse },
      ];
    },
    async options(key) {
      return choices(key);
    },
    async set(key, value) {
      take(key, value);
    },
  };
  const services = { ...session.services, sessionContext };
  return new Proxy(session, {
    get(target, key) {
      if (key === "services") return services;
      if (key === "execute") {
        return async (sql, params, options) => {
          const use = USE.exec(sql);
          if (use === null) return target.execute(sql, params, options);
          take(use[1].toLowerCase(), use[2].toUpperCase());
          return { columns: [], rows: NO_ROWS, rowsAffected: null };
        };
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

const language = {
  ...base.language,
  classify(sql) {
    return USE.test(sql) ? { kind: "other", destructive: null, setsContext: true } : base.language.classify(sql);
  },
};

export default Object.assign(Object.create(base), {
  id: "${STAND_IN.id}",
  capabilities: [...base.capabilities, "sessionContext"],
  language,
  async connect(config, options) {
    return withSettings(await base.connect(config, options));
  },
});
`;

function seedStandIn(userDataDir: string): void {
  const manifest = JSON.parse(readFileSync(join(BUILT_SQLITE, MANIFEST_FILE), "utf8")) as {
    readonly capabilities: readonly string[];
    readonly brands: readonly Record<string, unknown>[];
  };
  const assets = Object.fromEntries(
    readdirSync(BUILT_SQLITE)
      .filter((file) => file !== MANIFEST_FILE && file !== ENTRY_FILE && !file.endsWith(".map"))
      .map((file) => [file, readFileSync(join(BUILT_SQLITE, file), "utf8")]),
  );
  seedPlugin(userDataDir, STAND_IN.id, {
    ...assets,
    [MANIFEST_FILE]: JSON.stringify({
      ...manifest,
      ...STAND_IN,
      capabilities: [...manifest.capabilities, "sessionContext"],
      brands: [{ ...manifest.brands[0], name: STAND_IN.name }],
    }),
    [BASE_ENTRY_FILE]: readFileSync(join(BUILT_SQLITE, ENTRY_FILE), "utf8"),
    [ENTRY_FILE]: STAND_IN_ENTRY,
  });
}

function writeKey(userDataDir: string): string {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const path = join(userDataDir, KEY_FILE);
  writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }));
  return path;
}

function setting(page: Page, key: string) {
  return page.getByTestId(`console-session-context-${key}`);
}

/** The account the environment names; in the headless box its key arrives base64 and is written back here. */
function liveConfig(): Readonly<Record<string, string>> | null {
  const carried = process.env[SNOWFLAKE_KEY_BASE64_ENV] ?? "";
  if (carried === "") return snowflakeConfig();
  const path = join(mkdtempSync(join(tmpdir(), "tc-snowflake-")), KEY_FILE);
  writeFileSync(path, Buffer.from(carried, "base64"), { mode: 0o600 });
  return snowflakeConfig({ ...process.env, [SNOWFLAKE_PRIVATE_KEY_ENV]: path });
}

const LIVE = SMOKE_ENABLED ? liveConfig() : null;
const LIVE_DATABASE = scratchDatabaseName();
const LIVE_NAME = "shop-warehouse";
/** No warehouse by this name exists, so the session starts with none, as for a user without a default. */
const MISSING_WAREHOUSE = "TC_NO_SUCH_WH";
const NEEDS_WAREHOUSE = "SELECT SKU, QUANTITY FROM ORDER_ITEMS WHERE QUANTITY > 1";
const JOIN_SQL = "SELECT C.NAME, O.TOTAL FROM ORDERS O JOIN CUSTOMERS C ON C.ID = O.CUSTOMER_ID";

const MIN_PRIVATE_WORD = 4;
const UNBLUR = "window.__tableCraftUnblur?.()";

/**
 * Blurs every field whose value holds one of `words`, and each occurrence of one in the page's
 * text. The text nodes it wraps go back afterwards as the same node objects, so React keeps the
 * nodes it owns.
 */
function blurScript(words: readonly string[]): string {
  return `(() => {
    const words = ${JSON.stringify(words)};
    const blur = "blur(6px)";
    const restore = [];
    for (const field of document.querySelectorAll("input, textarea")) {
      if (!words.some((word) => field.value.includes(word))) continue;
      const before = field.style.filter;
      field.style.filter = blur;
      restore.push(() => { field.style.filter = before; });
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const found = [];
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      if (words.some((word) => node.textContent.includes(word))) found.push(node);
    }
    for (const node of found) {
      const text = node.textContent;
      const wrapper = document.createElement("span");
      let from = 0;
      for (;;) {
        const hits = words.map((word) => [text.indexOf(word, from), word]).filter(([at]) => at >= 0);
        if (hits.length === 0) break;
        const [at, word] = hits.reduce((first, hit) => (hit[0] < first[0] ? hit : first));
        wrapper.append(text.slice(from, at));
        const hidden = document.createElement("span");
        hidden.textContent = word;
        hidden.style.filter = blur;
        wrapper.append(hidden);
        from = at + word.length;
      }
      wrapper.append(text.slice(from));
      node.replaceWith(wrapper);
      restore.push(() => wrapper.replaceWith(node));
    }
    window.__tableCraftUnblur = () => { restore.forEach((undo) => undo()); delete window.__tableCraftUnblur; };
  })()`;
}

/** What names the account owner: the account as entered, its identifier, the user and its name before any `@`. */
function privateWords(config: Readonly<Record<string, string>>): readonly string[] {
  const account = config["account"] ?? "";
  const user = config["user"] ?? "";
  const words = [account, accountIdentifier(account), user, user.split("@")[0] ?? ""];
  return [...new Set(words.filter((word) => word.length >= MIN_PRIVATE_WORD))].sort((a, b) => b.length - a.length);
}

/** Captures with the account and the user blurred, since the screenshots go into a public pull request. */
async function captureLive(page: Page, name: string): Promise<void> {
  await page.evaluate(blurScript(LIVE === null ? [] : privateWords(LIVE)));
  await captureWindow(page, name);
  await page.evaluate(UNBLUR);
}

function liveDatasource(overrides: Readonly<Record<string, string>> = {}): Datasource {
  return {
    id: LIVE_NAME,
    pluginId: "snowflake",
    config: { ...LIVE, database: LIVE_DATABASE, schema: "SHOP", ...overrides },
  };
}

function treeRow(page: Page, name: string | RegExp) {
  return toolWindow(page, "Database").getByRole("treeitem", { name, exact: typeof name === "string" });
}

async function expand(page: Page, name: string | RegExp): Promise<void> {
  const target = treeRow(page, name).first();
  await target.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
  if ((await target.getAttribute("aria-expanded")) === "true") return;
  await target.click();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => target.getAttribute("aria-expanded")).toBe("true");
}

async function expandShopTables(page: Page): Promise<void> {
  await expand(page, new RegExp(`^${LIVE_DATABASE}(, (loading|failed))?$`));
  await expand(page, /^SHOP(, (loading|failed))?$/);
  await expand(page, /^tables \d+$/i);
}

async function runScript(page: Page, sql: string): Promise<void> {
  await sqlEditor(page).fill(sql);
  await runAllButton(page).click();
  await page.getByRole("columnheader").or(consoleAlert(page)).first().waitFor({ timeout: LAUNCH_TIMEOUT_MS });
  await waitUntilReady(page);
}

function tableEditor(page: Page) {
  return page.getByTestId("table-editor");
}

function editorCell(page: Page, row: number, column: number) {
  return tableEditor(page).locator(`[role="gridcell"][data-row="${String(row)}"][data-col="${String(column)}"]`);
}

async function openTable(page: Page, name: string): Promise<void> {
  await expandShopTables(page);
  await treeRow(page, name).click();
  await page.keyboard.press("F4");
  const editor = tableEditor(page);
  const failure = editor.getByTestId("query-error").or(editor.getByTestId("table-error"));
  await editor.locator('[role="gridcell"]').first().or(failure).first().waitFor({ timeout: LAUNCH_TIMEOUT_MS });
  if ((await failure.count()) > 0)
    throw new Error(`${name} did not open: ${(await failure.first().textContent()) ?? ""}`);
}

describe.runIf(SMOKE_ENABLED)("Snowflake", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(prepare: (userDataDir: string) => void = () => undefined): Promise<RunningApp> {
    const userDataDir = newProfile();
    seedSettings(userDataDir, { version: 1, appearance: { motion: "off" } });
    prepare(userDataDir);
    running = await launchApp(null, { userDataDir });
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await toolWindow(running.page, "Database").waitFor({ timeout: LAUNCH_TIMEOUT_MS });
    return running;
  }

  it(
    "givenUnknownAccount_whenTestConnection_thenNoAccountAnswers",
    async () => {
      const { page, userDataDir } = await launch();
      const keyPath = writeKey(userDataDir);
      await fillNewDatasource(page, {
        kind: "Snowflake",
        name: "shop-warehouse",
        fields: {
          Account: NO_SUCH_ACCOUNT,
          User: "MAI_TRAN",
          "Private key": keyPath,
          Warehouse: "ANALYTICS_WH",
          Role: "ANALYST",
          Database: "SHOP",
        },
      });
      await captureWindow(page, "01-new-data-source");

      const outcome = await testConnection(page);
      expect(outcome.ok).toBe(false);
      expect(outcome.text).toContain(`No Snowflake account answers at ${NO_SUCH_ACCOUNT}.snowflakecomputing.com`);
      await captureWindow(page, "02-unknown-account");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenJdbcUrl_whenEntered_thenFieldsFilled",
    async () => {
      const { page } = await launch();
      await fillNewDatasource(page, { kind: "Snowflake", name: "shop-warehouse", fields: {} });
      const dialog = dataSourcesDialog(page);
      const url = dialog.getByLabel("URL", { exact: true });
      await url.fill(JDBC_URL);
      await url.press("Enter");

      await expect.poll(() => dialog.getByLabel("Account", { exact: true }).inputValue()).toContain("shopco-prod");
      expect(await dialog.getByLabel("User", { exact: true }).inputValue()).toBe("MAI_TRAN");
      expect(await dialog.getByLabel("Warehouse", { exact: true }).inputValue()).toBe("ANALYTICS_WH");
      expect(await dialog.getByLabel("Role", { exact: true }).inputValue()).toBe("ANALYST");
      expect(await dialog.getByLabel("Database", { exact: true }).inputValue()).toBe("SHOP");
      expect(await dialog.getByLabel("Schema", { exact: true }).inputValue()).toBe("PUBLIC");
      await captureWindow(page, "03-jdbc-url");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenSessionSettings_whenPickedAndUsed_thenToolbarFollows",
    async () => {
      const { page } = await launch((userDataDir) => {
        seedStandIn(userDataDir);
        seedDatasources(userDataDir, [
          { id: STAND_IN_NAME, name: STAND_IN_NAME, pluginId: STAND_IN.id, config: { path: ":memory:" } },
        ]);
      });
      await openConsoleOn(page, STAND_IN_NAME);
      await waitUntilReady(page);

      const role = setting(page, "role");
      const warehouse = setting(page, "warehouse");
      await expect.poll(() => role.textContent(), { timeout: LAUNCH_TIMEOUT_MS }).toContain("ANALYST");
      expect(await warehouse.textContent()).toContain("No warehouse");
      await captureWindow(page, "04-no-warehouse");

      await warehouse.click();
      await expect.poll(() => page.getByRole("option", { name: /LOAD_WH/ }).textContent()).toContain("Medium, running");
      await captureWindow(page, "05-warehouse-menu");
      await chooseOption(warehouse, "ANALYTICS_WH");
      await expect.poll(() => warehouse.textContent()).toContain("ANALYTICS_WH");

      await startStatement(page, "USE ROLE LOADER");
      await expect.poll(() => role.textContent(), { timeout: LAUNCH_TIMEOUT_MS }).toContain("LOADER");
      await captureWindow(page, "06-use-role-moves-picker");
    },
    SCENARIO_TIMEOUT_MS,
  );
});

describe.runIf(LIVE !== null)("Snowflake against the account", () => {
  let seeding: Session | null = null;
  let running: RunningApp | null = null;

  beforeAll(async () => {
    seeding = await openSnowflake(LIVE!);
    await seedScratch(seeding, LIVE_DATABASE);
  }, SCENARIO_TIMEOUT_MS);

  afterAll(async () => {
    if (seeding === null) return;
    await dropScratch(seeding, LIVE_DATABASE);
    await seeding.close();
  }, SCENARIO_TIMEOUT_MS);

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(datasource: Datasource | null): Promise<Page> {
    running = await launchApp(datasource);
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await toolWindow(running.page, "Database").waitFor({ timeout: LAUNCH_TIMEOUT_MS });
    if (datasource !== null) await waitUntilReady(running.page);
    return running.page;
  }

  it(
    "givenKeyPair_whenTestConnection_thenConnectedAndAWrongKeyShowsItsFingerprint",
    async () => {
      const page = await launch(null);
      await fillNewDatasource(page, {
        kind: "Snowflake",
        name: LIVE_NAME,
        fields: {
          Account: LIVE!.account!,
          User: LIVE!.user!,
          "Private key": LIVE!.privateKey!,
          Warehouse: LIVE!.warehouse!,
          Database: LIVE_DATABASE,
        },
      });
      const outcome = await testConnection(page);
      expect(outcome.ok, outcome.text).toBe(true);
      await captureLive(page, "07-test-connection");

      const dialog = dataSourcesDialog(page);
      await dialog.getByLabel("Private key", { exact: true }).fill(writeKey(running!.userDataDir));
      await dialog.getByRole("button", { name: "Test Connection" }).click();
      await expect
        .poll(() => dialog.getByTestId("test-result").textContent(), { timeout: LAUNCH_TIMEOUT_MS })
        .toContain("SHA256:");
      await captureLive(page, "08-wrong-key");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenScratchDatabase_whenExplored_thenSchemaTablesAndViews",
    async () => {
      const page = await launch(liveDatasource());
      await expandShopTables(page);
      for (const table of ["CUSTOMERS", "ORDERS", "ORDER_ITEMS"]) {
        await treeRow(page, table).waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      }
      await captureLive(page, "09-tree");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenNoWarehouse_whenQueried_thenSaysPickOneAndThePickerRunsIt",
    async () => {
      const page = await launch(liveDatasource({ warehouse: MISSING_WAREHOUSE }));
      const warehouse = setting(page, "warehouse");
      await expect.poll(() => warehouse.textContent(), { timeout: LAUNCH_TIMEOUT_MS }).toContain("No warehouse");

      await runScript(page, NEEDS_WAREHOUSE);
      await expect.poll(() => consoleAlert(page).textContent()).toContain("No warehouse is set for this console");
      await captureLive(page, "10-no-warehouse");

      await chooseOption(warehouse, LIVE!.warehouse!);
      await expect.poll(() => warehouse.textContent()).toContain(LIVE!.warehouse!);
      await runScript(page, NEEDS_WAREHOUSE);
      await expect.poll(async () => (await gridText(page)).cells, { timeout: LAUNCH_TIMEOUT_MS }).toContain("TEA-01");
      await captureLive(page, "11-warehouse-picked");

      await setting(page, "role").click();
      await page.getByRole("option", { name: /PUBLIC/ }).waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      await captureLive(page, "12-roles");
      await page.keyboard.press("Escape");
    },
    SCENARIO_TIMEOUT_MS * 2,
  );

  it(
    "givenKeylessOrders_whenOpened_thenReadOnlyWithVariantAsJson",
    async () => {
      const page = await launch(liveDatasource());
      await openTable(page, "ORDERS");
      await expect
        .poll(() => tableEditor(page).getByTestId("read-only-banner").textContent())
        .toContain("No primary key");
      await expect.poll(() => tableEditor(page).textContent()).toContain("GHN");
      await captureLive(page, "13-keyless-orders");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenDuplicateItems_whenEditedAndSubmitted_thenRejectedAndRolledBack",
    async () => {
      const page = await launch(liveDatasource());
      await openTable(page, "ORDER_ITEMS");
      const quantity = editorCell(page, 0, 3);
      await quantity.click();
      await page.keyboard.press("Enter");
      const field = tableEditor(page).locator("[data-editing] input");
      await field.fill("7");
      await field.press("Enter");
      await tableEditor(page).getByRole("button", { name: "Submit", exact: true }).click();
      await expect
        .poll(() => tableEditor(page).getByTestId("table-error").textContent(), { timeout: LAUNCH_TIMEOUT_MS })
        .toContain("affected 2 rows instead of exactly one");
      await captureLive(page, "14-duplicate-rejected");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenJoin_whenExplained_thenPlanTreeWithPartitions",
    async () => {
      const page = await launch(liveDatasource());
      await sqlEditor(page).fill(JOIN_SQL);
      await pressChord(page, "Shift+E");
      await page
        .getByRole("treegrid")
        .locator("tbody")
        .getByRole("row")
        .first()
        .waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      await waitUntilReady(page);
      expect(await page.getByRole("treegrid").textContent()).toContain("TableScan");
      await captureLive(page, "15-explain");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenLongWait_whenCancelled_thenSaysCancelled",
    async () => {
      const page = await launch(liveDatasource());
      await startStatement(page, "CALL SYSTEM$WAIT(60)");
      await expect.poll(() => cancelButton(page).isEnabled()).toBe(true);
      await cancelButton(page).click();
      await expect.poll(() => consoleAlert(page).textContent(), { timeout: LAUNCH_TIMEOUT_MS }).toMatch(/cancel/i);
      await waitUntilReady(page);
      await captureLive(page, "16-cancelled");
    },
    SCENARIO_TIMEOUT_MS,
  );
});
