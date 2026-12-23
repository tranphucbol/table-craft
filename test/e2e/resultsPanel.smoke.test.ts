/**
 * The results panel's controls (issue 145, decision 186): closing result tabs, clearing Output and
 * hiding the panel, on a SQLite file. Gated, because it needs a display and a fresh build:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/results-panel \
 *     bun run test:smoke:headless test/e2e/resultsPanel.smoke.test.ts
 */
import type { Locator, Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { seededSqliteFile } from "../support/sqliteFixture.js";
import {
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  consoleAlert,
  consoleToolbar,
  EVIDENCE_WINDOW,
  evidenceFor,
  launchApp,
  newProfile,
  pressChord,
  runAllButton,
  SCENARIO_TIMEOUT_MS,
  seedSettings,
  setWindowSize,
  SMOKE_ENABLED,
  sqlEditor,
  waitUntilReady,
  type RunningApp,
} from "./harness.js";

const captureWindow = evidenceFor("results-panel");

const UPDATE = "UPDATE orders SET total = 21.50 WHERE id = 1";
const ORDERS = "SELECT id, customer_id, total, placed_at FROM orders ORDER BY total DESC";
const TOTALS = "SELECT customer_id, count(*) AS orders, sum(total) AS revenue FROM orders GROUP BY customer_id";
const SCRIPT = `${UPDATE};\n\n${ORDERS};\n\n${TOTALS};`;
const EDITABLE = "SELECT * FROM orders ORDER BY id";
const FAILING = "SELECT * FROM no_such_table";
/** The panel comes back at the size it had, to the pixel rounding of its layout. */
const SIZE_TOLERANCE_PX = 2;
const NUDGE_PX = 80;

function strip(page: Page): Locator {
  return page.getByRole("tablist", { name: "Results" });
}

function tab(page: Page, title: string): Locator {
  return strip(page)
    .getByRole("tab")
    .filter({ hasText: new RegExp(`^${title}$`) });
}

function panel(page: Page): Locator {
  return page.getByTestId("console-results");
}

function toggle(page: Page, name: "Hide Results" | "Show Results"): Locator {
  return consoleToolbar(page).getByRole("button", { name, exact: true });
}

function clearOutputButton(page: Page): Locator {
  return panel(page).getByRole("button", { name: "Clear Output", exact: true });
}

function closeButton(page: Page, title: string): Locator {
  return tab(page, title).locator(`button[aria-label="Close ${title}"]`);
}

function menuItem(page: Page, name: string): Locator {
  return page.getByRole("menuitem", { name, exact: true });
}

function outputLines(page: Page): Locator {
  return page.getByRole("log", { name: "Output" }).locator("[data-tone]");
}

async function titles(page: Page): Promise<string[]> {
  return strip(page).getByRole("tab").allTextContents();
}

async function selectedTitle(page: Page): Promise<string | null> {
  return strip(page).locator('[role="tab"][aria-selected="true"]').textContent();
}

async function focusedTitle(page: Page): Promise<string | null> {
  const focused = strip(page).locator('[role="tab"]:focus');
  return (await focused.count()) === 0 ? null : focused.textContent();
}

async function heightOf(element: Locator): Promise<number> {
  return (await element.boundingBox())?.height ?? 0;
}

async function runScript(page: Page, sql: string): Promise<void> {
  await sqlEditor(page).fill(sql);
  await page.keyboard.press("Escape");
  await runAllButton(page).click();
  await waitUntilReady(page);
}

describe.runIf(SMOKE_ENABLED)("the results panel", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    await closeApp(running?.app);
    running = null;
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(): Promise<Page> {
    const userDataDir = newProfile();
    seedSettings(userDataDir, { version: 1, appearance: { theme: "dark" } });
    running = await launchApp(
      { id: "shop", pluginId: "sqlite", config: { path: seededSqliteFile() } },
      { userDataDir },
    );
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await waitUntilReady(running.page);
    return running.page;
  }

  it(
    "givenResultTabs_whenClosedByButtonKeyAndMenu_thenANeighbourIsSelectedAndPinnedTabsStay",
    async () => {
      const page = await launch();
      await runScript(page, SCRIPT);
      await expect.poll(() => titles(page)).toEqual(["Output", "Result 1", "Result 2"]);
      await tab(page, "Result 1").click();
      expect(await closeButton(page, "Result 1").isVisible()).toBe(true);
      expect(await closeButton(page, "Result 2").isVisible()).toBe(false);
      await captureWindow(page, "01-result-tabs");
      await tab(page, "Result 2").hover();
      await closeButton(page, "Result 2").waitFor({ state: "visible" });

      // A right-click opens the menu without selecting the tab.
      await tab(page, "Result 2").click({ button: "right" });
      await menuItem(page, "Close Result Tab").waitFor();
      expect(await page.getByRole("menuitem").allTextContents()).toEqual([
        "Close Result Tab",
        "Close Other Result Tabs",
        "Close All Result Tabs",
        "Pin Result Tab",
      ]);
      await captureWindow(page, "02-tab-menu");
      await menuItem(page, "Pin Result Tab").click();
      await expect.poll(() => tab(page, "Result 2").getByLabel("Unpin Result 2").count()).toBe(1);
      expect(await tab(page, "Result 1").getAttribute("aria-selected")).toBe("true");

      await tab(page, "Result 2").click({ button: "right" });
      await menuItem(page, "Unpin Result Tab").waitFor();
      await menuItem(page, "Close All Result Tabs").click();
      await expect.poll(() => titles(page)).toEqual(["Output", "Result 2"]);
      expect(await selectedTitle(page)).toBe("Result 2");
      await captureWindow(page, "07-pinned-tab-kept");

      await tab(page, "Result 2").click({ button: "right" });
      expect(await menuItem(page, "Close Other Result Tabs").getAttribute("aria-disabled")).toBe("true");
      expect(await menuItem(page, "Close All Result Tabs").getAttribute("aria-disabled")).toBe("true");
      await page.keyboard.press("Escape");
      await closeButton(page, "Result 2").click();
      await expect.poll(() => titles(page)).toEqual(["Output"]);
      expect(await selectedTitle(page)).toBe("Output");

      await runScript(page, SCRIPT);
      await expect.poll(() => titles(page)).toHaveLength(3);
      await tab(page, "Output").click();
      await page.keyboard.press("ArrowRight");
      await expect.poll(() => focusedTitle(page)).toMatch(/^Result/);
      const closed = await focusedTitle(page);
      await page.keyboard.press("Delete");
      await expect.poll(() => titles(page)).toHaveLength(2);
      expect(await titles(page)).not.toContain(closed);
      await expect.poll(() => focusedTitle(page)).toMatch(/^Result/);
      await page.keyboard.press("Delete");
      await expect.poll(() => focusedTitle(page)).toBe("Output");
      await page.keyboard.press("Delete");
      expect(await titles(page)).toEqual(["Output"]);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenOutput_whenCleared_thenItEmptiesAndItsMenuHasNothingLeftToClear",
    async () => {
      const page = await launch();
      await runScript(page, SCRIPT);
      await tab(page, "Result 1").click();
      expect(await clearOutputButton(page).count()).toBe(0);
      await tab(page, "Output").click();
      await expect.poll(() => outputLines(page).count()).toBe(3);
      expect(await clearOutputButton(page).isEnabled()).toBe(true);
      await captureWindow(page, "03-output-selected");

      await clearOutputButton(page).click();
      await page.getByText("Run a statement to see its result.").waitFor();
      expect(await outputLines(page).count()).toBe(0);
      expect(await clearOutputButton(page).isEnabled()).toBe(false);
      expect(await titles(page)).toEqual(["Output", "Result 1", "Result 2"]);
      await captureWindow(page, "04-output-cleared");

      await tab(page, "Output").click({ button: "right" });
      expect(await page.getByRole("menuitem").allTextContents()).toEqual(["Clear Output", "Close All Result Tabs"]);
      expect(await menuItem(page, "Clear Output").getAttribute("aria-disabled")).toBe("true");
      await menuItem(page, "Close All Result Tabs").click();
      await expect.poll(() => titles(page)).toEqual(["Output"]);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenAHiddenPanel_whenAnythingReportsIntoIt_thenItComesBackAtItsSize",
    async () => {
      const page = await launch();
      await runScript(page, SCRIPT);
      await panel(page).waitFor();

      const separator = page.getByTestId("console-editor").locator("xpath=following-sibling::*[@role='separator'][1]");
      const box = await separator.boundingBox();
      if (box === null) throw new Error("The console has no separator between its editor and results.");
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + NUDGE_PX, { steps: 4 });
      await page.mouse.up();
      const size = await heightOf(panel(page));
      const editorSize = await heightOf(page.getByTestId("console-editor"));

      const expectShownAtItsSize = async () => {
        await panel(page).waitFor();
        await expect
          .poll(async () => Math.abs((await heightOf(panel(page))) - size))
          .toBeLessThanOrEqual(SIZE_TOLERANCE_PX);
        expect(await toggle(page, "Hide Results").getAttribute("aria-pressed")).toBe("true");
      };

      await panel(page).getByRole("button", { name: "Hide Results", exact: true }).click();
      await panel(page).waitFor({ state: "detached" });
      expect(await toggle(page, "Show Results").getAttribute("aria-pressed")).toBe("false");
      expect(await heightOf(page.getByTestId("console-editor"))).toBeGreaterThanOrEqual(editorSize + size);
      await captureWindow(page, "05-results-hidden");

      await toggle(page, "Show Results").click();
      await expectShownAtItsSize();
      expect(await titles(page)).toEqual(["Output", "Result 1", "Result 2"]);

      await sqlEditor(page).click();
      await pressChord(page, "j");
      await panel(page).waitFor({ state: "detached" });
      await pressChord(page, "Enter");
      await expectShownAtItsSize();
      await waitUntilReady(page);
      await captureWindow(page, "08-results-back-after-a-run");

      await pressChord(page, "j");
      await panel(page).waitFor({ state: "detached" });
      await pressChord(page, "Shift+E");
      await expectShownAtItsSize();
      await tab(page, "Plan").waitFor();

      await pressChord(page, "j");
      await panel(page).waitFor({ state: "detached" });
      await runScript(page, FAILING);
      await expectShownAtItsSize();
      await consoleAlert(page)
        .or(outputLines(page).filter({ hasText: "no_such_table" }))
        .first()
        .waitFor();
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenUnsubmittedEdits_whenTheTabCloses_thenItAsksAndCancelKeepsTheTab",
    async () => {
      const page = await launch();
      await runScript(page, EDITABLE);
      await page.getByRole("button", { name: "Add Row", exact: true }).waitFor();
      const total = page.locator('[role="gridcell"][data-row="0"][data-col="2"]');
      await total.click();
      await page.keyboard.press("Enter");
      const field = page.locator("[data-editing] input");
      await field.fill("42.42");
      await field.press("Enter");
      await page.getByTestId("pending-changes").waitFor();

      const dialog = page.getByRole("dialog");
      await closeButton(page, "Result 1").click();
      await dialog.waitFor();
      expect(await dialog.textContent()).toContain("Submit or discard them to close the tab.");
      await captureWindow(page, "06-unsubmitted-edits");
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      expect(await titles(page)).toEqual(["Output", "Result 1"]);
      expect(await page.getByTestId("pending-changes").count()).toBe(1);

      await tab(page, "Result 1").click({ button: "right" });
      await menuItem(page, "Close All Result Tabs").click();
      await dialog.waitFor();
      await dialog.getByRole("button", { name: /^Discard/ }).click();
      await expect.poll(() => titles(page)).toEqual(["Output"]);
    },
    SCENARIO_TIMEOUT_MS,
  );
});
