/**
 * PostgreSQL database discovery (decision 177) against the compose PostgreSQL; creates and drops
 * its own tc_pr111_* databases and role. Regenerate the evidence with:
 * TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/pr-111 bun run test:smoke:db:headless:postgres test/e2e/postgresDatabases.smoke.test.ts
 */
import { afterEach, describe, expect, it } from "vitest";
import type { Locator, Page } from "playwright-core";
import postgres from "@table-craft/plugin-postgres";
import { databaseEnabled, POSTGRES_CONFIG } from "../support/databases.js";
import { seededSqliteFile } from "../support/sqliteFixture.js";
import {
  answerSecretPrompt,
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  consoleAlert,
  dataSourcesDialog,
  editorTabs,
  enginePids,
  EVIDENCE_WINDOW,
  evidenceFor,
  findAction,
  gridText,
  launchApp,
  LAUNCH_TIMEOUT_MS,
  newProfile,
  openConsoleOn,
  readProfileFile,
  runStatement,
  SCENARIO_TIMEOUT_MS,
  seedDatasources,
  setWindowSize,
  SMOKE_ENABLED,
  treeNode,
  waitUntilReady,
  type RunningApp,
} from "./harness.js";

const SOURCE = "Postgres discovery";
const OWN_DATABASE = POSTGRES_CONFIG.database;
const SIBLING = "postgres";
const LIMITED = "Postgres limited";
const LIMITED_ROLE = "tc_pr111_limited";
const DENIED_DATABASE = "tc_pr111_denied";
const FRESH_DATABASE = "tc_pr111_fresh";
const READ_ONLY_PROBE = "tc_pr111_read_only_probe";
const ALL_LABEL = "All databases and schemas";
const SETTLE_MS = 400;
const capture = evidenceFor("pr-111");

async function captureWindow(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(SETTLE_MS);
  await capture(page, name);
}

async function adminRows(sql: string, database: string = OWN_DATABASE): Promise<readonly unknown[]> {
  const session = await postgres.connect({ ...POSTGRES_CONFIG, database }, { readOnly: false });
  try {
    const result = await session.execute(sql);
    const rows: unknown[] = [];
    for await (const row of result.rows) rows.push(row);
    return rows;
  } finally {
    await session.close();
  }
}

async function ensureDatabase(name: string): Promise<void> {
  if ((await adminRows(`SELECT 1 FROM pg_database WHERE datname = '${name}'`)).length === 0)
    await adminRows(`CREATE DATABASE ${name}`);
}

async function openPicker(page: Page, name: string): Promise<Locator> {
  await treeNode(page, name).first().click();
  await findAction(page, "Manage Shown Schemas");
  const dialog = page.getByRole("dialog", { name: `Manage Shown Schemas — ${name}` });
  await dialog.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
  await expect
    .poll(() => dialog.locator("ul[aria-busy]").getAttribute("aria-busy"), { timeout: LAUNCH_TIMEOUT_MS })
    .toBe("false");
  return dialog;
}

async function pickerNames(dialog: Locator): Promise<readonly string[]> {
  return (await dialog.getByRole("listitem").allTextContents()).map((text) => text.trim());
}

async function savePicker(dialog: Locator): Promise<void> {
  await dialog.getByRole("button", { name: "OK" }).click();
  await dialog.waitFor({ state: "detached", timeout: LAUNCH_TIMEOUT_MS });
}

function savedDatasources(userDataDir: string) {
  return (
    JSON.parse(readProfileFile(userDataDir, "datasources.json") ?? "null") as {
      datasources: { id: string; name: string; shownDatabases?: string[]; config: { database?: string } }[];
    }
  ).datasources;
}

describe.runIf(SMOKE_ENABLED && databaseEnabled("postgres"))("PostgreSQL database discovery", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
  }, CLOSE_HOOK_TIMEOUT_MS);

  it(
    "givenConnectedSource_whenDatabasePicked_thenSiblingOpensItsOwnSessionUnderTheSource",
    async () => {
      const userDataDir = newProfile();
      const { password, ...config } = POSTGRES_CONFIG;
      seedDatasources(userDataDir, [
        { id: "pg-discovery", name: SOURCE, pluginId: "postgres", config, secretModes: { password: "untilRestart" } },
      ]);
      running = await launchApp(null, { userDataDir });
      const { app, page } = running;
      await setWindowSize(app, EVIDENCE_WINDOW);
      await openConsoleOn(page, SOURCE);
      await answerSecretPrompt(page, SOURCE, password);
      await waitUntilReady(page);

      let picker = await openPicker(page, SOURCE);
      await expect.poll(() => pickerNames(picker), { timeout: LAUNCH_TIMEOUT_MS }).toContain(SIBLING);
      const names = await pickerNames(picker);
      expect(names).toContain(OWN_DATABASE);
      expect(names.filter((name) => name.startsWith("template"))).toEqual([]);
      expect(await picker.getByRole("checkbox", { name: ALL_LABEL }).isChecked()).toBe(false);
      expect(await picker.getByRole("checkbox", { name: SIBLING, exact: true }).isChecked()).toBe(false);
      expect(await treeNode(page, SIBLING).count()).toBe(0);
      await captureWindow(page, "01-picker-lists-databases");

      await picker.getByRole("checkbox", { name: SIBLING, exact: true }).check();
      await savePicker(picker);
      await treeNode(page, SIBLING).waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      expect(await treeNode(page, SOURCE).count()).toBe(1);
      expect(await treeNode(page, `${SOURCE} / ${SIBLING}`).count()).toBe(0);
      expect(await treeNode(page, OWN_DATABASE).count()).toBe(1);
      await captureWindow(page, "02-sibling-under-source");

      await runStatement(page, "SELECT current_database()");
      await expect.poll(async () => (await gridText(page)).cells).toEqual([OWN_DATABASE]);
      await captureWindow(page, "03-source-console-database");
      await openConsoleOn(page, SIBLING);
      await expect.poll(() => editorTabs(page).count(), { timeout: LAUNCH_TIMEOUT_MS }).toBe(2);
      await waitUntilReady(page);
      await runStatement(page, "SELECT current_database()");
      await expect.poll(async () => (await gridText(page)).cells, { timeout: LAUNCH_TIMEOUT_MS }).toEqual([SIBLING]);
      expect(await page.getByRole("dialog", { name: `Connect to ${SOURCE}` }).count()).toBe(0);
      await captureWindow(page, "04-sibling-console-database");

      picker = await openPicker(page, SOURCE);
      await picker.getByRole("checkbox", { name: SIBLING, exact: true }).uncheck();
      await savePicker(picker);
      await expect.poll(() => treeNode(page, SIBLING).count()).toBe(0);
      expect(await treeNode(page, SOURCE).getAttribute("data-state")).toBe("connected");
      await captureWindow(page, "05-sibling-hidden-source-connected");
      picker = await openPicker(page, SOURCE);
      await picker.getByRole("checkbox", { name: SIBLING, exact: true }).check();
      await savePicker(picker);
      await treeNode(page, SIBLING).waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      expect(await treeNode(page, SOURCE).getAttribute("data-state")).toBe("connected");
      await captureWindow(page, "06-sibling-shown-again");

      const saved = savedDatasources(userDataDir);
      expect(saved.map(({ id, name }) => ({ id, name }))).toEqual([{ id: "pg-discovery", name: SOURCE }]);
      expect(saved[0]?.shownDatabases).toEqual([SIBLING]);
      expect(saved[0]?.config.database).toBe(OWN_DATABASE);
      await treeNode(page, SIBLING).click();
      await findAction(page, "Data Source Properties");
      const properties = dataSourcesDialog(page);
      await expect
        .poll(() => properties.getByRole("listbox", { name: "Data sources" }).getByRole("option").count())
        .toBe(1);
      await captureWindow(page, "07-properties-from-sibling-show-only-source");
      await properties.getByRole("button", { name: "Cancel", exact: true }).click();
      await properties.waitFor({ state: "detached", timeout: LAUNCH_TIMEOUT_MS });

      await openConsoleOn(page, SIBLING);
      await waitUntilReady(page);
      expect((await enginePids(app)).length).toBe(2);
      await treeNode(page, SOURCE).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Disconnect" }).click();
      await expect.poll(() => enginePids(app), { timeout: LAUNCH_TIMEOUT_MS }).toEqual([]);
      await captureWindow(page, "08-source-disconnect-stops-sibling");

      await treeNode(page, SOURCE).click();
      await findAction(page, "Data Source Properties");
      await properties.getByRole("checkbox", { name: "Refuse writes in this data source's sessions" }).check();
      await properties.getByRole("button", { name: "OK", exact: true }).click();
      await properties.waitFor({ state: "detached", timeout: LAUNCH_TIMEOUT_MS });
      await openConsoleOn(page, SOURCE);
      await waitUntilReady(page);
      await treeNode(page, SOURCE).click();
      await page.keyboard.press("ArrowRight");
      await treeNode(page, SIBLING).waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      const tabs = await editorTabs(page).count();
      await openConsoleOn(page, SIBLING);
      await expect.poll(() => editorTabs(page).count(), { timeout: LAUNCH_TIMEOUT_MS }).toBe(tabs + 1);
      await waitUntilReady(page);
      await runStatement(page, `CREATE TABLE ${READ_ONLY_PROBE} (id integer)`);
      await expect.poll(() => consoleAlert(page).first().textContent()).toMatch(/read-only transaction/);
      const created = await adminRows(
        `SELECT 1 FROM information_schema.tables WHERE table_name = '${READ_ONLY_PROBE}'`,
        SIBLING,
      );
      expect(created).toEqual([]);
      await captureWindow(page, "09-sibling-read-only-after-source-change");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenRestrictedRole_whenServerGainsDatabase_thenPickerOmitsForbiddenAndSynchronizeFindsNew",
    async () => {
      await adminRows(`DROP DATABASE IF EXISTS ${FRESH_DATABASE}`);
      await adminRows(`DO $$ BEGIN
        IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '${LIMITED_ROLE}') THEN
          CREATE ROLE ${LIMITED_ROLE} LOGIN PASSWORD '${LIMITED_ROLE}';
        END IF;
      END $$`);
      await ensureDatabase(DENIED_DATABASE);
      await adminRows(`REVOKE CONNECT ON DATABASE ${DENIED_DATABASE} FROM PUBLIC`);
      try {
        const userDataDir = newProfile();
        const { password: _password, ...config } = POSTGRES_CONFIG;
        seedDatasources(userDataDir, [
          {
            id: "pg-limited",
            name: LIMITED,
            pluginId: "postgres",
            config: { ...config, user: LIMITED_ROLE },
            secretModes: { password: "never" },
          },
        ]);
        running = await launchApp(null, { userDataDir });
        const { app, page } = running;
        await setWindowSize(app, EVIDENCE_WINDOW);
        await openConsoleOn(page, LIMITED);
        await answerSecretPrompt(page, LIMITED, LIMITED_ROLE);
        await waitUntilReady(page);

        let picker = await openPicker(page, LIMITED);
        await expect.poll(() => pickerNames(picker), { timeout: LAUNCH_TIMEOUT_MS }).toContain(SIBLING);
        const names = await pickerNames(picker);
        expect(names).not.toContain(DENIED_DATABASE);
        expect(names.filter((name) => name.startsWith("template"))).toEqual([]);
        await captureWindow(page, "10-restricted-picker");
        await picker.getByRole("button", { name: "Cancel" }).click();

        await ensureDatabase(FRESH_DATABASE);
        await treeNode(page, LIMITED).click({ button: "right" });
        await page.getByRole("menuitem", { name: "Synchronize" }).click();
        picker = await openPicker(page, LIMITED);
        await expect.poll(() => pickerNames(picker), { timeout: LAUNCH_TIMEOUT_MS }).toContain(FRESH_DATABASE);
        expect(await picker.getByRole("checkbox", { name: FRESH_DATABASE, exact: true }).isChecked()).toBe(false);
        expect(await treeNode(page, FRESH_DATABASE).count()).toBe(0);
        await captureWindow(page, "11-new-database-after-synchronize");
        await picker.getByRole("button", { name: "Cancel" }).click();
      } finally {
        await closeApp(running?.app);
        running = null;
        await adminRows(`DROP DATABASE IF EXISTS ${FRESH_DATABASE} WITH (FORCE)`);
        await adminRows(`DROP DATABASE IF EXISTS ${DENIED_DATABASE} WITH (FORCE)`);
      }
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenSqlite_whenManagingShownSchemas_thenSchemaPickerWorksAsBefore",
    async () => {
      const userDataDir = newProfile();
      seedDatasources(userDataDir, [
        { id: "local-sqlite", name: "Local SQLite fixture", pluginId: "sqlite", config: { path: seededSqliteFile() } },
      ]);
      running = await launchApp(null, { userDataDir });
      const { app, page } = running;
      await setWindowSize(app, EVIDENCE_WINDOW);
      await openConsoleOn(page, "Local SQLite fixture");
      await waitUntilReady(page);
      await treeNode(page, "Local SQLite fixture").click();
      await findAction(page, "Manage Shown Schemas");
      const dialog = page.getByRole("dialog", { name: "Manage Shown Schemas — Local SQLite fixture" });
      await dialog.getByRole("checkbox", { name: "main" }).waitFor();
      expect(await dialog.getByRole("checkbox", { name: "All schemas" }).isChecked()).toBe(true);
      await captureWindow(page, "12-sqlite-schema-picker");
      await dialog.getByRole("checkbox", { name: "All schemas" }).uncheck();
      await dialog.getByRole("checkbox", { name: "main" }).uncheck();
      await dialog.getByRole("checkbox", { name: "main" }).check();
      await savePicker(dialog);
      await treeNode(page, "main").waitFor({ timeout: LAUNCH_TIMEOUT_MS });
    },
    SCENARIO_TIMEOUT_MS,
  );
});
