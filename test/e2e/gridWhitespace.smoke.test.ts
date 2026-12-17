/**
 * The result grid keeps a cell's spaces: TiDB's EXPLAIN draws its operator tree with leading
 * spaces, and a multi-line MySQL value stays one line with its indentation. Gated, because it
 * needs a display, a fresh build and the containers:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/grid-whitespace bun run test:smoke:db:headless test/e2e/gridWhitespace.smoke.test.ts
 */
import type { Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { MYSQL_CONFIG, TIDB_CONFIG } from "../support/databases.js";
import {
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  columnSnapshot,
  DATABASES_ENABLED,
  EVIDENCE_WINDOW,
  evidenceFor,
  launchApp,
  runStatement,
  SCENARIO_TIMEOUT_MS,
  setWindowSize,
  treeNode,
  waitUntilReady,
  type Datasource,
  type RunningApp,
} from "./harness.js";

const captureWindow = evidenceFor("grid-whitespace");

const MYSQL: Datasource = { id: "mysql", pluginId: "mysql", config: MYSQL_CONFIG };
const TIDB: Datasource = { id: "tidb", pluginId: "mysql", config: TIDB_CONFIG };

/** Tables every TiDB has, so the run needs no fixture in its scratch database. */
const TREE_SQL =
  "EXPLAIN SELECT t.table_name FROM information_schema.tables t JOIN information_schema.columns c ON c.table_name = t.table_name";
const MULTILINE_SQL =
  "SELECT CONCAT('  first line', CHAR(10 USING utf8mb4), '    second', CHAR(9 USING utf8mb4), 'line') AS note";
const MULTILINE_SHOWN = "  first line↵    second    line";
const LEADING_SPACES = /^ */;

function idCells(page: Page) {
  return page.locator('[role="gridcell"][data-col="0"]');
}

function indentOf(text: string): number {
  return LEADING_SPACES.exec(text)?.[0].length ?? 0;
}

/**
 * Pixels from a cell's left edge to its first visible character. Collapsed spaces draw nothing, so
 * an indented cell starts where a flush one does unless the grid keeps them.
 */
async function textInset(page: Page, row: number): Promise<number> {
  return page.evaluate(`(() => {
    const cell = document.querySelector('[role="gridcell"][data-row="${String(row)}"][data-col="0"]');
    const text = cell.firstChild;
    const first = text.textContent.search(/\\S/);
    const range = document.createRange();
    range.setStart(text, first);
    range.setEnd(text, first + 1);
    return range.getBoundingClientRect().left - cell.getBoundingClientRect().left;
  })()`);
}

/**
 * Pixels a cell's text runs past its content box; above zero the grid clips it to `…`. A column
 * sized to its widest cell must fit it whole.
 */
async function overflowPx(page: Page, row: number): Promise<number> {
  return page.evaluate(`(() => {
    const cell = document.querySelector('[role="gridcell"][data-row="${String(row)}"][data-col="0"]');
    const style = getComputedStyle(cell);
    const range = document.createRange();
    range.selectNodeContents(cell.firstChild);
    const content = cell.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    return range.getBoundingClientRect().width - content;
  })()`);
}

describe.runIf(DATABASES_ENABLED)("grid whitespace live test", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(datasource: Datasource): Promise<Page> {
    running = await launchApp(datasource);
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await waitUntilReady(running.page);
    return running.page;
  }

  it(
    "givenTidbExplain_whenShownInTheGrid_thenTheOperatorTreeKeepsItsIndentation",
    async () => {
      const page = await launch(TIDB);
      await runStatement(page, TREE_SQL);
      await page.keyboard.press("Escape");
      await expect.poll(async () => (await columnSnapshot(idCells(page))).length).toBeGreaterThan(2);

      const ids = await columnSnapshot(idCells(page));
      const deepest = ids.reduce((best, text, row) => (indentOf(text) > indentOf(ids[best] ?? "") ? row : best), 0);
      expect(indentOf(ids[deepest] ?? "")).toBeGreaterThan(0);
      expect(await textInset(page, deepest)).toBeGreaterThan(await textInset(page, 0));
      expect(await overflowPx(page, deepest)).toBeLessThanOrEqual(0);
      await treeNode(page, TIDB.id).click();
      await page.keyboard.press("ArrowLeft");
      await captureWindow(page, "01-tidb-explain-indented");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenMysqlMultilineValue_whenShownInTheGrid_thenOneLineWithBreakMarksAndIndentation",
    async () => {
      const page = await launch(MYSQL);
      await runStatement(page, MULTILINE_SQL);
      await page.keyboard.press("Escape");
      await expect.poll(async () => columnSnapshot(idCells(page))).toEqual([MULTILINE_SHOWN]);
      expect(await textInset(page, 0)).toBeGreaterThan(0);
      expect(await overflowPx(page, 0)).toBeLessThanOrEqual(0);
      await captureWindow(page, "02-mysql-multiline-one-line");
    },
    SCENARIO_TIMEOUT_MS,
  );
});
