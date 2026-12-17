/**
 * Decision 182's live test: a CSV exported from the result grid starts with the UTF-8 byte order
 * mark, so Excel shows a TiDB plan's `├─` and Vietnamese accents instead of mojibake, and the
 * mark turned off in Settings → Data Editor leaves it out. SQLite only:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/182 bun run test:smoke:headless test/e2e/exportByteOrderMark.smoke.test.ts
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import {
  answerExportDialog,
  closeApp,
  CLOSE_HOOK_TIMEOUT_MS,
  EVIDENCE_WINDOW,
  evidenceFor,
  evidenceTextFor,
  LAUNCH_TIMEOUT_MS,
  launchApp,
  pressChord,
  runAllButton,
  SCENARIO_TIMEOUT_MS,
  setWindowSize,
  showServices,
  SMOKE_ENABLED,
  sqlEditor,
  toolWindow,
  waitUntilReady,
  type RunningApp,
} from "./harness.js";

const captureWindow = evidenceFor("182");
const writeEvidence = evidenceTextFor("182");

const PLAN_SQL =
  "SELECT '├─IndexRangeScan_5(Build)' AS id, 'Thanh toán' AS note " +
  "UNION ALL SELECT '└─TableRowIDScan_6(Probe)', 'Thanh toán thành công'";
const PLAN_CSV = "id,note\n├─IndexRangeScan_5(Build),Thanh toán\n└─TableRowIDScan_6(Probe),Thanh toán thành công\n";
const UTF8_MARK = [0xef, 0xbb, 0xbf];
const SHOWN_BYTES = 16;

function hexDump(bytes: Uint8Array): string {
  return Array.from(bytes.subarray(0, SHOWN_BYTES), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
}

function settingsDialog(page: Page) {
  return page.getByRole("dialog", { name: "Settings" });
}

function doneExports(page: Page) {
  return toolWindow(page, "Services").locator('[role="treeitem"][data-kind="export"][data-state="done"]');
}

describe.runIf(SMOKE_ENABLED)("CSV export byte order mark live test", () => {
  let running: RunningApp | null = null;
  const scratch: string[] = [];

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
    for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true });
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(): Promise<Page> {
    running = await launchApp();
    const page = running.page;
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await waitUntilReady(page);
    await showServices(page);
    return page;
  }

  async function exportPlan(page: Page, file: string): Promise<Uint8Array> {
    await sqlEditor(page).fill(PLAN_SQL);
    await sqlEditor(page).press("Escape");
    await runAllButton(page).click();
    await waitUntilReady(page);
    await page.getByRole("columnheader").first().waitFor({ timeout: LAUNCH_TIMEOUT_MS });

    const folder = mkdtempSync(join(tmpdir(), "table-craft-bom-"));
    scratch.push(folder);
    const path = join(folder, file);
    await page
      .getByRole("toolbar", { name: "Result" })
      .getByRole("button", { name: "Export Data…", exact: true })
      .click();
    await answerExportDialog(page, path, "CSV");
    await doneExports(page).waitFor({ timeout: LAUNCH_TIMEOUT_MS });
    return new Uint8Array(readFileSync(path));
  }

  it(
    "givenPlanWithBoxDrawingAndVietnamese_whenExportedAsCsv_thenFileStartsWithUtf8ByteOrderMark",
    async () => {
      const page = await launch();
      const bytes = await exportPlan(page, "plan.csv");

      expect(Array.from(bytes.subarray(0, UTF8_MARK.length))).toEqual(UTF8_MARK);
      expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)).toBe(`\uFEFF${PLAN_CSV}`);
      writeEvidence("plan.csv", bytes);
      writeEvidence("plan.csv.hex.txt", `${hexDump(bytes)}\n`);
      await captureWindow(page, "01-csv-exported-with-mark");
    },
    SCENARIO_TIMEOUT_MS,
  );

  it(
    "givenByteOrderMarkTurnedOffInSettings_whenExportedAsCsv_thenFileStartsWithTheHeader",
    async () => {
      const page = await launch();
      await pressChord(page, ",");
      const settings = settingsDialog(page);
      await settings.getByRole("tablist", { name: "Settings pages" }).getByRole("tab", { name: "Data Editor" }).click();
      const mark = settings.getByRole("checkbox", { name: "Start CSV and TSV files with a byte order mark" });
      await expect(mark.isChecked()).resolves.toBe(true);
      await mark.uncheck();
      await captureWindow(page, "02-setting-turned-off");
      await settings.getByRole("button", { name: "Close", exact: true }).click();
      await expect.poll(() => settings.count()).toBe(0);

      const bytes = await exportPlan(page, "plain.csv");

      expect(new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes)).toBe(PLAN_CSV);
      writeEvidence("plain.csv.hex.txt", `${hexDump(bytes)}\n`);
      await captureWindow(page, "03-csv-exported-without-mark");
    },
    SCENARIO_TIMEOUT_MS,
  );
});
