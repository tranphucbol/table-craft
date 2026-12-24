/**
 * The results panel's controls (issue 145, decision 186): closing result tabs, clearing Output and
 * hiding the panel, on a SQLite file; a refused close beside a running statement, on MySQL; and
 * closing a result whose cursor is still open, on MySQL, TiDB and PostgreSQL. Gated, because it
 * needs a display, a fresh build and the `test/db/compose.yml` containers. Writes the stills and the
 * clips of the evidence videos:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/results-panel \
 *     bun run test:smoke:db:headless:postgres test/e2e/resultsPanel.smoke.test.ts
 */
import { randomUUID } from "node:crypto";
import type { Locator, Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import mysql from "@table-craft/plugin-mysql";
import postgres from "@table-craft/plugin-postgres";
import { MYSQL_CONFIG, POSTGRES_CONFIG, serverSkipped, TIDB_CONFIG } from "../support/databases.js";
import { hundredThousandRows } from "../support/manyRows.js";
import { seededSqliteFile } from "../support/sqliteFixture.js";
import { evidenceClipFor, type EvidenceClip } from "./evidenceClip.js";
import {
  cancelButton,
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  computedOpacity,
  consoleAlert,
  consoleToolbar,
  DATABASES_ENABLED,
  EVIDENCE_WINDOW,
  evidenceFor,
  LAUNCH_TIMEOUT_MS,
  launchApp,
  newProfile,
  pressChord,
  runAllButton,
  SCENARIO_TIMEOUT_MS,
  seedSettings,
  setWindowSize,
  SMOKE_ENABLED,
  sqlEditor,
  startStatement,
  waitUntilReady,
  type Datasource,
  type RunningApp,
} from "./harness.js";

const captureWindow = evidenceFor("results-panel");
const recordClip = evidenceClipFor("results-panel");

const UPDATE = "UPDATE orders SET total = 21.50 WHERE id = 1";
const ORDERS = "SELECT id, customer_id, total, placed_at FROM orders ORDER BY total DESC";
const TOTALS = "SELECT customer_id, count(*) AS orders, sum(total) AS revenue FROM orders GROUP BY customer_id";
const SCRIPT = `${UPDATE};\n\n${ORDERS};\n\n${TOTALS};`;
const EDITABLE = "SELECT * FROM orders ORDER BY id";
/** Still running when the tab is closed, on a server that can cancel it, which SQLite cannot. */
const SLOW = "SELECT SLEEP(30) AS slept";
const ORDER_TOTAL = "SELECT * FROM orders WHERE id =";
const SAVED_TOTALS = "SELECT id, total FROM orders WHERE id <= 2 ORDER BY id";
const FAILING = "SELECT * FROM no_such_table";
/** The panel comes back at the size it had, to the pixel rounding of its layout. */
const SIZE_TOLERANCE_PX = 2;
const NUDGE_PX = 80;
/** Long enough that a statement which ends by itself would be gone from the server's list. */
const STILL_OPEN_MS = 2_000;
const MARKER_COLUMN = "AS pad";

interface CursorTarget {
  readonly name: string;
  readonly datasource: Datasource;
  /** Counts the server's sessions still working on the statement that holds `marker`. */
  readonly working: (marker: string) => Promise<number>;
}

async function countRows(plugin: typeof mysql | typeof postgres, config: object, sql: string): Promise<number> {
  const session = await plugin.connect(plugin.connectionSchema.parse(config) as never, { readOnly: false });
  try {
    const result = await session.execute(sql);
    let count = 0;
    for await (const _row of result.rows) count += 1;
    return count;
  } finally {
    await session.close();
  }
}

function processesHolding(view: string): (marker: string) => string {
  return (marker) =>
    `SELECT id FROM information_schema.${view} WHERE info LIKE '%${marker}%' AND info NOT LIKE '%information_schema%'`;
}

const MYSQL: Datasource = { id: "mysql", pluginId: "mysql", config: MYSQL_CONFIG };

const CURSOR_TARGETS: readonly CursorTarget[] = [
  {
    name: "mysql",
    datasource: MYSQL,
    working: (marker) => countRows(mysql, MYSQL_CONFIG, processesHolding("processlist")(marker)),
  },
  {
    name: "tidb",
    datasource: { id: "tidb", pluginId: "mysql", config: TIDB_CONFIG },
    // A TiDB behind a load balancer lists only its own node's sessions in `processlist`.
    working: (marker) => countRows(mysql, TIDB_CONFIG, processesHolding("cluster_processlist")(marker)),
  },
  {
    name: "postgres",
    datasource: { id: "pg", pluginId: "postgres", config: POSTGRES_CONFIG },
    working: (marker) =>
      countRows(
        postgres,
        POSTGRES_CONFIG,
        `SELECT pid FROM pg_stat_activity WHERE query LIKE '%${marker}%' AND state <> 'idle' AND pid <> pg_backend_pid()`,
      ),
  },
];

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

async function editFirstTotal(page: Page, text: string, clip: EvidenceClip): Promise<void> {
  await page.getByRole("button", { name: "Add Row", exact: true }).waitFor();
  await page.locator('[role="gridcell"][data-row="0"][data-col="2"]').click();
  await page.keyboard.press("Enter");
  const field = page.locator("[data-editing] input");
  await field.fill("");
  await clip.type(field, text);
  await field.press("Enter");
  await page.getByTestId("pending-changes").waitFor();
  await clip.moment("edited", page.getByTestId("pending-changes"));
  await clip.pause();
}

async function runScript(page: Page, sql: string): Promise<void> {
  await sqlEditor(page).fill(sql);
  await page.keyboard.press("Escape");
  await runAllButton(page).click();
  await waitUntilReady(page);
}

/** `runScript`, typed for the clip while one is recorded. */
async function typeAndRun(page: Page, clip: EvidenceClip, sql: string): Promise<void> {
  await sqlEditor(page).fill("");
  await clip.type(sqlEditor(page), sql);
  await page.keyboard.press("Escape");
  await clip.moment("run", runAllButton(page));
  await runAllButton(page).click();
  await waitUntilReady(page);
}

describe.runIf(SMOKE_ENABLED)("the results panel", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    await closeApp(running?.app);
    running = null;
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(datasource?: Datasource, settings: object = {}): Promise<Page> {
    const userDataDir = newProfile();
    seedSettings(userDataDir, { version: 1, appearance: { theme: "dark" }, ...settings });
    running = await launchApp(datasource ?? { id: "shop", pluginId: "sqlite", config: { path: seededSqliteFile() } }, {
      userDataDir,
    });
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await waitUntilReady(running.page);
    return running.page;
  }

  it(
    "givenResultTabs_whenClosedByButtonKeyAndMenu_thenANeighbourIsSelectedAndPinnedTabsStay",
    async () => {
      const page = await launch();
      const clip = await recordClip(running!.app, page, "close-result-tabs");
      await typeAndRun(page, clip, `${ORDERS}; ${TOTALS}; ${EDITABLE};`);
      await expect.poll(() => titles(page)).toEqual(["Output", "Result 1", "Result 2", "Result 3"]);
      await clip.moment("results", strip(page));
      await clip.pause();
      await tab(page, "Result 3").click();
      await clip.moment("close-button", closeButton(page, "Result 3"));
      await clip.pause();
      await closeButton(page, "Result 3").click();
      await expect.poll(() => titles(page)).toEqual(["Output", "Result 1", "Result 2"]);
      expect(await selectedTitle(page)).toBe("Result 2");
      await clip.moment("neighbour", tab(page, "Result 2"));
      await clip.pause();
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
      await menuItem(page, "Pin Result Tab").hover();
      await clip.moment("pin", menuItem(page, "Pin Result Tab"));
      await clip.pause();
      await menuItem(page, "Pin Result Tab").click();
      await expect.poll(() => tab(page, "Result 2").getByLabel("Unpin Result 2").count()).toBe(1);
      expect(await tab(page, "Result 1").getAttribute("aria-selected")).toBe("true");

      await tab(page, "Result 2").click({ button: "right" });
      await menuItem(page, "Unpin Result Tab").waitFor();
      await menuItem(page, "Close All Result Tabs").hover();
      await clip.moment("close-all", menuItem(page, "Close All Result Tabs"));
      await clip.pause();
      await menuItem(page, "Close All Result Tabs").click();
      await expect.poll(() => titles(page)).toEqual(["Output", "Result 2"]);
      expect(await selectedTitle(page)).toBe("Result 2");
      await clip.moment("pinned-kept", tab(page, "Result 2"));
      await clip.pause();
      await clip.stop();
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
      await page.keyboard.press("Shift+Delete");
      await page.keyboard.press("Alt+Backspace");
      expect(await titles(page)).toHaveLength(3);
      await page.keyboard.press("Delete");
      await expect.poll(() => titles(page)).toHaveLength(2);
      expect(await titles(page)).not.toContain(closed);
      await expect.poll(() => focusedTitle(page)).toMatch(/^Result/);
      await page.keyboard.press("Backspace");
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
      const clip = await recordClip(running!.app, page, "clear-output");
      await typeAndRun(page, clip, SCRIPT.replaceAll("\n\n", " "));
      await tab(page, "Result 1").click();
      expect(await clearOutputButton(page).count()).toBe(0);
      await tab(page, "Output").click();
      await expect.poll(() => outputLines(page).count()).toBe(3);
      expect(await clearOutputButton(page).isEnabled()).toBe(true);
      await captureWindow(page, "03-output-selected");
      await clip.moment("clear-button", clearOutputButton(page));
      await clip.pause();

      await clearOutputButton(page).click();
      await page.getByText("Run a statement to see its result.").waitFor();
      expect(await outputLines(page).count()).toBe(0);
      expect(await clearOutputButton(page).isEnabled()).toBe(false);
      expect(await titles(page)).toEqual(["Output", "Result 1", "Result 2"]);
      await clip.moment("cleared", strip(page));
      await clip.pause();
      await clip.stop();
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
      const clip = await recordClip(running!.app, page, "hide-results");
      await clip.moment("shown", panel(page));
      await clip.pause();
      await pressChord(page, "j");
      await panel(page).waitFor({ state: "detached" });
      await clip.moment("hidden", toggle(page, "Show Results"));
      await clip.pause();
      await sqlEditor(page).fill("");
      await clip.type(sqlEditor(page), TOTALS);
      await page.keyboard.press("Escape");
      expect(await panel(page).count()).toBe(0);
      await clip.moment("run");
      await pressChord(page, "Enter");
      await expectShownAtItsSize();
      await waitUntilReady(page);
      await clip.moment("back", panel(page));
      await clip.pause();
      await clip.stop();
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
      const clip = await recordClip(running!.app, page, "close-asks");
      await typeAndRun(page, clip, EDITABLE);
      await editFirstTotal(page, "42.42", clip);

      const dialog = page.getByRole("dialog");
      await closeButton(page, "Result 1").click();
      await dialog.waitFor();
      expect(await dialog.textContent()).toContain("Submit or discard them to close the tab.");
      await expect.poll(() => computedOpacity(dialog)).toBe("1");
      await captureWindow(page, "06-unsubmitted-edits");
      await clip.moment("prompt", dialog);
      await clip.pause();
      await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      expect(await titles(page)).toEqual(["Output", "Result 1"]);
      expect(await page.getByTestId("pending-changes").count()).toBe(1);
      await clip.moment("kept", tab(page, "Result 1"));
      await clip.pause();
      await clip.stop();

      await tab(page, "Result 1").click({ button: "right" });
      await menuItem(page, "Close All Result Tabs").click();
      await dialog.waitFor();
      await dialog.getByRole("button", { name: /^Discard/ }).click();
      await expect.poll(() => titles(page)).toEqual(["Output"]);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenTwoEditedTabs_whenAllCloseAndAreSubmitted_thenBothAreSavedAndClosed",
    async () => {
      const page = await launch();
      const clip = await recordClip(running!.app, page, "close-submits");
      await typeAndRun(page, clip, `${ORDER_TOTAL} 1; ${ORDER_TOTAL} 2;`);
      await tab(page, "Result 1").click();
      await editFirstTotal(page, "11.11", clip);
      await tab(page, "Result 2").click();
      await editFirstTotal(page, "22.22", clip);

      await tab(page, "Result 1").click({ button: "right" });
      await menuItem(page, "Close All Result Tabs").click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor();
      expect(await dialog.textContent()).toContain("Submit or discard them to close the tabs.");
      await expect.poll(() => computedOpacity(dialog)).toBe("1");
      await clip.moment("prompt", dialog);
      await clip.pause();
      await dialog.getByRole("button", { name: /^Submit/ }).click();
      await expect.poll(() => titles(page)).toEqual(["Output"]);
      expect(await consoleAlert(page).count()).toBe(0);
      await clip.moment("closed", strip(page));
      await clip.pause();

      await typeAndRun(page, clip, SAVED_TOTALS);
      await expect.poll(() => titles(page)).toEqual(["Output", "Result 1"]);
      const total = (row: number) => page.locator(`[role="gridcell"][data-row="${String(row)}"][data-col="1"]`);
      await expect.poll(() => total(0).textContent()).toBe("11.11");
      expect(await total(1).textContent()).toBe("22.22");
      await clip.moment("saved", total(0));
      await clip.pause();
      await clip.stop();
      await captureWindow(page, "12-both-tabs-saved");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it.runIf(DATABASES_ENABLED)(
    "givenUnsubmittedEditsAndARunningStatement_whenTheTabCloses_thenItStaysAndSaysWhy",
    async () => {
      const page = await launch(MYSQL);
      const clip = await recordClip(running!.app, page, "close-refused");
      await typeAndRun(page, clip, EDITABLE);
      await editFirstTotal(page, "42.42", clip);
      await tab(page, "Result 1").getByLabel("Pin Result 1").click();
      await tab(page, "Result 1").getByLabel("Unpin Result 1").waitFor();

      await sqlEditor(page).fill("");
      await clip.type(sqlEditor(page), SLOW);
      await page.keyboard.press("Escape");
      await runAllButton(page).click();
      await expect.poll(() => cancelButton(page).isEnabled()).toBe(true);
      await clip.moment("running", cancelButton(page));
      await clip.pause();
      await closeButton(page, "Result 1").click();

      await consoleAlert(page).filter({ hasText: "Nothing was closed" }).waitFor();
      expect(await page.getByRole("dialog").count()).toBe(0);
      expect(await titles(page)).toEqual(["Output", "Result 1"]);
      expect(await selectedTitle(page)).toBe("Result 1");
      await clip.moment("refused", consoleAlert(page));
      await clip.pause();
      await clip.stop();
      await captureWindow(page, "09-close-refused");

      await cancelButton(page).click();
      await waitUntilReady(page);
      expect(await consoleAlert(page).filter({ hasText: "Nothing was closed" }).count()).toBe(0);
      await tab(page, "Result 1").click();
      expect(await page.getByTestId("pending-changes").count()).toBe(1);
      await closeButton(page, "Result 1").click();
      await page.getByRole("dialog").waitFor();
    },
    SCENARIO_TIMEOUT_MS,
  );

  for (const { name, datasource, working } of CURSOR_TARGETS) {
    it.runIf(DATABASES_ENABLED && !serverSkipped(datasource.pluginId))(
      `givenAnOpenCursorOn_${name}_whenItsTabCloses_thenTheServerStopsTheStatement`,
      async () => {
        const marker = `open_${randomUUID().replaceAll("-", "")}`;
        // Without the row limit the statement runs as written and its cursor stays open (decision 162).
        const page = await launch(datasource, { data: { limitInSql: false } });
        await startStatement(page, hundredThousandRows().replace(MARKER_COLUMN, `AS ${marker}`));
        await expect
          .poll(() => page.getByTestId("result-state").textContent(), { timeout: LAUNCH_TIMEOUT_MS })
          .toBe("500+ rows");
        await waitUntilReady(page);
        expect(await working(marker)).toBe(1);
        await page.waitForTimeout(STILL_OPEN_MS);
        expect(await working(marker)).toBe(1);
        await captureWindow(page, `10-${name}-open-cursor`);

        await closeButton(page, "Result 1").click();
        await expect.poll(() => titles(page)).toEqual(["Output"]);
        await expect.poll(() => working(marker), { timeout: LAUNCH_TIMEOUT_MS }).toBe(0);

        await runScript(page, "SELECT 1 AS one");
        await expect.poll(() => titles(page)).toHaveLength(2);
        await tab(page, "Output").click();
        expect(await page.getByRole("log", { name: "Output" }).textContent()).not.toMatch(
          /still running|Reconnected|could not be closed/,
        );
        await captureWindow(page, `11-${name}-cursor-closed`);
      },
      SCENARIO_TIMEOUT_MS,
    );
  }
});
