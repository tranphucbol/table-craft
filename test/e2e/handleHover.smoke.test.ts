import { afterEach, describe, expect, it } from "vitest";
import {
  closeApp,
  EVIDENCE_WINDOW,
  launchApp,
  setWindowSize,
  SMOKE_ENABLED,
  waitUntilReady,
  type RunningApp,
} from "./harness.js";

/** Where `page.mouse` goes to leave the window: Chromium ends the document's hover there. */
const OUTSIDE_WINDOW = -5;
const TRANSPARENT = "rgba(0, 0, 0, 0)";

interface Styled {
  readonly ownerDocument: {
    readonly defaultView: { getComputedStyle(element: unknown, pseudo: string): { backgroundColor: string } };
  };
}

describe.runIf(SMOKE_ENABLED)("resize handle hover", () => {
  let running: RunningApp | null = null;
  afterEach(async () => {
    await closeApp(running?.app);
  }, 30_000);

  it("givenPointerOnGapHandle_whenItLeavesTheWindow_thenTheMarkGoes", async () => {
    running = await launchApp();
    const { app, page } = running;
    await setWindowSize(app, EVIDENCE_WINDOW);
    await waitUntilReady(page);
    const handle = page.getByRole("separator").first();
    const mark = () =>
      handle.evaluate((element) => {
        const styled = element as unknown as Styled;
        return styled.ownerDocument.defaultView.getComputedStyle(element, "::after").backgroundColor;
      });
    const box = await handle.boundingBox();
    if (box === null) throw new Error("The gap handle has no box");
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await expect.poll(async () => (await handle.getAttribute("data-separator")) ?? "").toBe("hover");
    expect(await mark()).not.toBe(TRANSPARENT);

    await page.mouse.move(OUTSIDE_WINDOW, OUTSIDE_WINDOW);

    expect(await handle.getAttribute("data-separator")).toBe("hover");
    await expect.poll(mark).toBe(TRANSPARENT);
  }, 120_000);
});
