/**
 * Window material (decision 184): Strong by default, menus and Find Action blur what lies behind
 * them, Solid and High contrast draw them opaque, and the Window section of Settings holds the
 * material beside Reduce borders. The headless box is Linux, where the frame itself stays solid;
 * macOS vibrancy and Windows Mica need the host. SQLite on a seeded file:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/reduce-borders bun run test:smoke:headless test/e2e/windowMaterial.smoke.test.ts
 */
import type { Locator, Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { seededSqliteFile } from "../support/sqliteFixture.js";
import {
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  EVIDENCE_WINDOW,
  evidenceFor,
  launchApp,
  newProfile,
  openConsoleOn,
  paletteInput,
  pressChord,
  runStatement,
  SCENARIO_TIMEOUT_MS,
  seedSettings,
  setWindowSize,
  SMOKE_ENABLED,
  waitUntilReady,
  type RunningApp,
} from "./harness.js";

const captureWindow = evidenceFor("reduce-borders");

const MATERIAL_ATTRIBUTE = "data-material";
const PALETTE_SURFACE = "xpath=ancestor::*[contains(@class, 'backdrop-palette')][1]";
const MENU_BLUR = "blur(12px)";
const PALETTE_BLUR = "blur(16px)";
const NO_BACKDROP = "none";
const QUERY = "SELECT * FROM type_probe ORDER BY id";

/** The few DOM members the evaluation touches; the e2e program is compiled without the DOM lib. */
interface Styled {
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: Styled): { readonly backdropFilter: string } };
  };
}

function backdropOf(locator: Locator): Promise<string> {
  return locator.evaluate(
    (element: Styled) => element.ownerDocument.defaultView.getComputedStyle(element).backdropFilter,
  );
}

function materialOf(page: Page): Promise<string | null> {
  return page.locator("html").getAttribute(MATERIAL_ATTRIBUTE);
}

function firstCell(page: Page): Locator {
  return page.getByRole("grid").getByRole("gridcell").first();
}

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Settings" });
}

describe.runIf(SMOKE_ENABLED)("window material live test", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(appearance: object): Promise<Page> {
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
    await waitUntilReady(page);
    await runStatement(page, QUERY);
    await firstCell(page).waitFor();
    return page;
  }

  async function openFindAction(page: Page): Promise<Locator> {
    await pressChord(page, "Shift+A");
    const input = paletteInput(page, "Find Action");
    await input.waitFor();
    await input.fill("export");
    return input.locator(PALETTE_SURFACE);
  }

  it(
    "givenDefaultMaterial_whenMenuAndFindActionOpen_thenBothBlurTheWindowBehind",
    async () => {
      const page = await launch({ theme: "dark" });

      expect(await materialOf(page)).toBe("strong");
      await firstCell(page).click({ button: "right" });
      const menu = page.getByRole("menu").first();
      await menu.waitFor();
      expect(await backdropOf(menu)).toContain(MENU_BLUR);
      await captureWindow(page, "05-strong-context-menu");
      await page.keyboard.press("Escape");
      await expect.poll(() => page.getByRole("menu").count()).toBe(0);

      const palette = await openFindAction(page);
      expect(await backdropOf(palette)).toContain(PALETTE_BLUR);
      await captureWindow(page, "06-strong-find-action");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenDefaultMaterial_whenPopoverOpens_thenItBlursLikeAMenu",
    async () => {
      const page = await launch({ theme: "dark" });

      await page.getByTestId("notification-bell").click();
      const popover = page.getByTestId("notices-popover");
      await popover.waitFor();
      expect(await backdropOf(popover)).toContain(MENU_BLUR);
      await captureWindow(page, "09-strong-popover");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenSolidMaterial_whenFindActionOpens_thenItDrawsOpaque",
    async () => {
      const page = await launch({ theme: "dark", windowMaterial: "solid" });

      expect(await materialOf(page)).toBe("solid");
      expect(await backdropOf(await openFindAction(page))).toBe(NO_BACKDROP);
      await captureWindow(page, "07-solid-find-action");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenStrongWithHighContrast_whenWindowOpens_thenMaterialFallsBackToSolid",
    async () => {
      const page = await launch({ theme: "highContrast", windowMaterial: "strong" });

      expect(await materialOf(page)).toBe("solid");
      expect(await backdropOf(await openFindAction(page))).toBe(NO_BACKDROP);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenSettings_whenAppearanceShows_thenWindowSectionOffersMaterialAndReduceBorders",
    async () => {
      const page = await launch({ theme: "dark" });

      await pressChord(page, ",");
      const dialog = settingsDialog(page);
      await dialog.waitFor();
      const material = dialog.getByRole("radiogroup", { name: "Window material" });
      const reduceBorders = dialog.getByRole("checkbox", { name: "Reduce borders" });
      await reduceBorders.scrollIntoViewIfNeeded();
      expect(await material.getByRole("radio", { name: "Strong" }).isChecked()).toBe(true);
      expect(await reduceBorders.isChecked()).toBe(true);

      await reduceBorders.uncheck();
      await expect
        .poll(() =>
          page
            .locator("html")
            .evaluate((element: { hasAttribute(name: string): boolean }) =>
              element.hasAttribute("data-reduce-borders"),
            ),
        )
        .toBe(false);
      await captureWindow(page, "08-settings-window-section");
    },
    SCENARIO_TIMEOUT_MS,
  );
});
