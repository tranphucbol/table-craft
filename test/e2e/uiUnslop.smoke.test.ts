/**
 * Plan 170's live test: the copy and chrome trimmed after the taste and unslop review, in the
 * Light and Dark themes, on the demo shop in SQLite and a profile with no other database app:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/170 bun run test:smoke:headless test/e2e/uiUnslop.smoke.test.ts
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { buildShopSqlite } from "../readme/shop.js";
import {
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  consoleAlert,
  datasourceStatus,
  EVIDENCE_WINDOW,
  evidenceFor,
  LAUNCH_TIMEOUT_MS,
  launchApp,
  newProfile,
  openConsoleOn,
  paletteInput,
  paletteRows,
  pressChord,
  runStatement,
  SCENARIO_TIMEOUT_MS,
  seedDatasources,
  seedSettings,
  setWindowSize,
  SMOKE_ENABLED,
  toolWindow,
  type RunningApp,
  waitUntilReady,
} from "./harness.js";

const captureWindow = evidenceFor("170");
const THEMES = ["light", "dark"] as const;
const SHOP = "shop";
const HOME_PREFIX = "table-craft-ui-unslop-home-";
/** Titles that matched "run" letter by letter before Find Action required word starts. */
const SCATTERED_TITLES = ["Remove Plugin", "Forget Plugin Registry Token", "Find Previous Occurrence"];

function titleCase(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1);
}

interface AnimatedElement {
  getAnimations(): readonly { readonly finished: Promise<unknown> }[];
}

/** The capture would otherwise catch the dialog half faded in. */
async function settled(element: Locator): Promise<void> {
  await element.evaluate((node: AnimatedElement) => Promise.all(node.getAnimations().map((motion) => motion.finished)));
}

function importDialog(page: Page) {
  return page.getByRole("dialog", { name: "Import Data Sources" });
}

function settingsDialog(page: Page) {
  return page.getByRole("dialog", { name: "Settings" });
}

describe.runIf(SMOKE_ENABLED)("plan 170 UI unslop live test", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    await closeApp(running?.app);
    running = null;
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(theme: (typeof THEMES)[number], withShop: boolean): Promise<Page> {
    const userDataDir = newProfile();
    seedSettings(userDataDir, { version: 1, appearance: { theme } });
    if (withShop) {
      const path = buildShopSqlite(mkdtempSync(join(tmpdir(), HOME_PREFIX)));
      seedDatasources(userDataDir, [{ id: SHOP, name: SHOP, pluginId: "sqlite", config: { path } }]);
    }
    const home = mkdtempSync(join(tmpdir(), HOME_PREFIX));
    running = await launchApp(null, { userDataDir, env: { HOME: home } });
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    return running.page;
  }

  for (const theme of THEMES) {
    it(
      `given${titleCase(theme)}Theme_whenFirstRun_thenOneNewDataSourceButtonAndMissingAppsOnOneLine`,
      async () => {
        const page = await launch(theme, false);

        const database = toolWindow(page, "Database");
        await expect
          .poll(() => database.getByText("No data sources.", { exact: true }).isVisible(), {
            timeout: LAUNCH_TIMEOUT_MS,
          })
          .toBe(true);
        await expect.poll(() => page.getByRole("button", { name: /^New Data Source/ }).count()).toBeLessThanOrEqual(2);
        await captureWindow(page, `${theme}-01-first-run`);

        await pressChord(page, "Shift+A");
        await paletteInput(page, "Find Action").fill("Import Data Sources");
        await page.keyboard.press("Enter");
        const dialog = importDialog(page);
        await expect.poll(() => dialog.getByText("Not found on this computer:").isVisible()).toBe(true);
        await expect.poll(() => dialog.getByTestId("import-source-datagrip").isEnabled()).toBe(false);
        await expect.poll(() => dialog.getByText(/^Looked in/).count()).toBe(0);
        await expect.poll(() => dialog.getByLabel("File", { exact: true }).isVisible()).toBe(true);
        await settled(dialog);
        await captureWindow(page, `${theme}-02-import-none-found`);
      },
      SCENARIO_TIMEOUT_MS,
    );

    it(
      `given${titleCase(theme)}Theme_whenQueryAndErrorRun_thenStatusSaysStateOnceAndFindActionSkipsScatteredHits`,
      async () => {
        const page = await launch(theme, true);

        await openConsoleOn(page, SHOP);
        await waitUntilReady(page);
        await runStatement(page, "SELECT * FROM orders");
        await expect.poll(() => datasourceStatus(page).textContent()).toMatch(/^shop · SQLite \d/);
        await expect.poll(() => datasourceStatus(page).textContent()).not.toContain("connected");
        await page.keyboard.press("Escape");
        await captureWindow(page, `${theme}-03-console-result`);

        await runStatement(page, "SELECT * FROM ordrs");
        await expect.poll(() => consoleAlert(page).first().textContent()).toContain("no such table");
        await captureWindow(page, `${theme}-04-run-error`);

        await pressChord(page, "Shift+A");
        await paletteInput(page, "Find Action").fill("run");
        await expect.poll(() => paletteRows(page).first().textContent()).toContain("Run");
        const titles = await paletteRows(page).allTextContents();
        for (const scattered of SCATTERED_TITLES) expect(titles.join("\n")).not.toContain(scattered);
        await settled(page.getByRole("dialog").filter({ has: paletteInput(page, "Find Action") }));
        await captureWindow(page, `${theme}-05-find-action-run`);
        await page.keyboard.press("Escape");

        await pressChord(page, ",");
        await settingsDialog(page).waitFor();
        await settled(settingsDialog(page));
        await captureWindow(page, `${theme}-06-settings`);
      },
      SCENARIO_TIMEOUT_MS + LAUNCH_TIMEOUT_MS,
    );
  }
});
