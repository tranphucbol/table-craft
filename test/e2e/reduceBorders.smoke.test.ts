/**
 * Reduce borders (decision 183): on by default, it drops the result tab strip and toolbar
 * lines while the editor strip and the grid keep theirs, and High contrast keeps every border. SQLite on a seeded file, so it needs only a
 * display and a fresh build:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/reduce-borders bun run test:smoke:headless test/e2e/reduceBorders.smoke.test.ts
 */
import type { Locator, Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { seededSqliteFile } from "../support/sqliteFixture.js";
import { evidenceClipFor } from "./evidenceClip.js";
import {
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  editorTabs,
  EVIDENCE_WINDOW,
  evidenceFor,
  launchApp,
  newProfile,
  openConsoleOn,
  pressChord,
  runStatement,
  SCENARIO_TIMEOUT_MS,
  seedSettings,
  setWindowSize,
  SMOKE_ENABLED,
  toolWindow,
  waitUntilReady,
  type RunningApp,
} from "./harness.js";

const captureWindow = evidenceFor("reduce-borders");
const recordClip = evidenceClipFor("reduce-borders");

const REDUCE_BORDERS_ATTRIBUTE = "data-reduce-borders";
const TRANSPARENT = "rgba(0, 0, 0, 0)";
/** Ported themes whose frame stops short of 1.20:1, so without the setting their islands draw `border`. */
const WEAK_FRAME_THEMES = ["onedarkpro-dark", "dracula-dark", "tokyonight-light"] as const;
const ISLAND = "xpath=ancestor::div[contains(@class, 'rounded-island')][1]";
const QUERY = "SELECT * FROM type_probe ORDER BY id";
/** Enough rows that the grid scrolls, so hovering it shows the scrollbar. */
const LONG_QUERY =
  "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 300) SELECT i, 'row ' || i AS label FROM n";
/** Long enough for each step's caption to be read in the evidence video. */
const STEP_HOLD_MS = 1_800;
const SCROLLBAR_HOLD_MS = 1_500;
/** A wheel step a frame, so the clip shows the thumb travel rather than jump. */
const SCROLL_STEPS = 30;
const SCROLL_STEP_PX = 40;
const SCROLL_STEP_MS = 33;
/** Three, so the evidence shows the selected tab among inactive ones. */
const CONSOLES = 3;
/** The room the tab strips leave around each tab (`ui/reduced.ts`). */
const TAB_ROOM_PX = 6;

interface Borders {
  readonly top: string;
  readonly bottom: string;
  readonly right: string;
}

interface Style {
  readonly borderTopColor: string;
  readonly borderBottomColor: string;
  readonly borderRightColor: string;
  readonly backgroundColor: string;
}

/** The few DOM members the evaluation touches; the e2e program is compiled without the DOM lib. */
interface Styled {
  readonly ownerDocument: { readonly defaultView: { getComputedStyle(element: Styled): Style } };
}

function bordersOf(locator: Locator): Promise<Borders> {
  return locator.evaluate((element: Styled) => {
    const style = element.ownerDocument.defaultView.getComputedStyle(element);
    return { top: style.borderTopColor, bottom: style.borderBottomColor, right: style.borderRightColor };
  });
}

interface Box {
  readonly top: number;
  readonly left: number;
  readonly height: number;
}

function boxOf(locator: Locator): Promise<Box> {
  return locator.evaluate((element: { getBoundingClientRect(): Box }) => {
    const { top, left, height } = element.getBoundingClientRect();
    return { top, left, height };
  });
}

function backgroundOf(locator: Locator): Promise<string> {
  return locator.evaluate(
    (element: Styled) => element.ownerDocument.defaultView.getComputedStyle(element).backgroundColor,
  );
}

function reduced(page: Page): Promise<boolean> {
  return page
    .locator("html")
    .evaluate(
      (element: { hasAttribute(name: string): boolean }, name: string) => element.hasAttribute(name),
      REDUCE_BORDERS_ATTRIBUTE,
    );
}

function editorStrip(page: Page): Locator {
  return page.getByRole("tablist", { name: "Editor tabs" });
}

function resultStrip(page: Page): Locator {
  return page.getByRole("tablist", { name: "Results" });
}

function firstCell(page: Page): Locator {
  return page.getByRole("grid").getByRole("gridcell").first();
}

describe.runIf(SMOKE_ENABLED)("reduce borders live test", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(appearance: object, query = QUERY): Promise<Page> {
    const userDataDir = newProfile();
    seedSettings(userDataDir, { version: 1, appearance });
    running = await launchApp(
      { id: "lite", pluginId: "sqlite", config: { path: seededSqliteFile() } },
      { userDataDir },
    );
    const { page } = running;
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await waitUntilReady(page);
    await openConsoleOn(page, "lite");
    await openConsoleOn(page, "lite");
    await expect.poll(() => editorTabs(page).count()).toBe(CONSOLES);
    await waitUntilReady(page);
    await runStatement(page, query);
    await firstCell(page).waitFor();
    return page;
  }

  it(
    "givenReduceBordersOff_whenWindowOpens_thenEveryBorderStays",
    async () => {
      const page = await launch({ theme: "dark", reduceBorders: false });

      expect(await reduced(page)).toBe(false);
      expect((await bordersOf(editorStrip(page))).bottom).not.toBe(TRANSPARENT);
      await captureWindow(page, "01-off-full-borders");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenDefaultSettings_whenWindowOpens_thenResultStripLineGoesAndGridLinesStay",
    async () => {
      const page = await launch({ theme: "dark" });
      const cellLine = (await bordersOf(firstCell(page))).right;
      const resultTabs = page.getByRole("tablist", { name: "Results" }).getByRole("tab");

      expect(await reduced(page)).toBe(true);
      expect((await bordersOf(editorStrip(page))).bottom).not.toBe(TRANSPARENT);
      expect((await bordersOf(resultStrip(page))).bottom).toBe(TRANSPARENT);
      expect(cellLine).not.toBe(TRANSPARENT);
      expect((await bordersOf(editorStrip(page).locator(ISLAND))).top).toBe(TRANSPARENT);
      expect(await backgroundOf(resultTabs.last())).not.toBe(await backgroundOf(resultTabs.first()));
      const strip = await boxOf(editorStrip(page));
      const firstTab = await boxOf(editorStrip(page).getByRole("tab").first().locator("xpath=.."));
      expect(firstTab.top - strip.top).toBe(TAB_ROOM_PX);
      expect(firstTab.left - strip.left).toBe(TAB_ROOM_PX);
      expect((await boxOf(toolWindow(page, "Database").locator("header"))).height).toBe(strip.height);
      expect((await boxOf(resultStrip(page))).height).toBe(strip.height);
      await page.getByRole("treeitem", { name: "main" }).click();
      await captureWindow(page, "02-reduced-dark");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenReduceBordersOnLight_whenWindowOpens_thenResultStripLineGoes",
    async () => {
      const page = await launch({ theme: "light", reduceBorders: true });

      expect(await reduced(page)).toBe(true);
      expect((await bordersOf(resultStrip(page))).bottom).toBe(TRANSPARENT);
      await page.getByRole("treeitem", { name: "main" }).click();
      await captureWindow(page, "03-reduced-light");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it.each(WEAK_FRAME_THEMES)(
    "givenThemeWhoseFrameNeedsAnEdge_whenReduceBordersOn_thenIslandEdgeGoes (%s)",
    async (theme) => {
      const page = await launch({ theme });

      expect(await reduced(page)).toBe(true);
      expect((await bordersOf(editorStrip(page).locator(ISLAND))).top).toBe(TRANSPARENT);
      await page.getByRole("treeitem", { name: "main" }).click();
      await captureWindow(page, `05-reduced-${theme}`);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenReduceBordersWithHighContrast_whenWindowOpens_thenEveryBorderStays",
    async () => {
      const page = await launch({ theme: "highContrast", reduceBorders: true });

      expect(await reduced(page)).toBe(false);
      expect((await bordersOf(resultStrip(page))).bottom).not.toBe(TRANSPARENT);
      await captureWindow(page, "04-high-contrast-keeps-borders");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenFullBorders_whenReduceBordersTurnedOnInSettings_thenLinesGoAtOnce",
    async () => {
      const page = await launch({ theme: "dark", reduceBorders: false }, LONG_QUERY);
      await page.keyboard.press("Escape");
      await expect.poll(() => page.locator(".cm-tooltip-autocomplete").count()).toBe(0);
      const clip = await recordClip(running!.app, page, "turn-on-reduce-borders");
      await clip.moment("default", resultStrip(page));
      await clip.pause(STEP_HOLD_MS);

      await pressChord(page, ",");
      const dialog = page.getByRole("dialog", { name: "Settings" });
      const checkbox = dialog.getByRole("checkbox", { name: "Reduce borders" });
      await checkbox.scrollIntoViewIfNeeded();
      await clip.moment("settings", checkbox);
      await clip.pause(STEP_HOLD_MS);
      await checkbox.check();
      await expect.poll(() => reduced(page)).toBe(true);
      await clip.pause(STEP_HOLD_MS);
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await dialog.waitFor({ state: "detached" });

      expect((await bordersOf(resultStrip(page))).bottom).toBe(TRANSPARENT);
      await clip.moment("reduced", resultStrip(page));
      await clip.pause(STEP_HOLD_MS);
      const grid = page.getByRole("grid");
      await grid.hover();
      await clip.moment("scrollbar", grid);
      for (let step = 0; step < SCROLL_STEPS; step += 1) {
        await page.mouse.wheel(0, SCROLL_STEP_PX);
        await page.waitForTimeout(SCROLL_STEP_MS);
      }
      await clip.pause(SCROLLBAR_HOLD_MS);
      await clip.stop();
    },
    SCENARIO_TIMEOUT_MS,
  );
});
