/**
 * A recorded clip for a plan's live test, the moving counterpart of `evidenceFor`: a chain of
 * actions (type, then the countdown stops, then deny) that a row of stills cannot show. It reuses the
 * README's CDP screencast (decision 036), so every painted frame is in the clip at its own time, and
 * writes `<EVIDENCE_DIR>/<name>.mp4` with `<name>.moments.json`: each `moment()` as seconds into the
 * clip, with the element's box in CSS pixels, for the evidence video's captions and marks
 * (`.agents/skills/local-testing/references/ui-evidence.md`).
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { ElectronApplication, Locator, Page } from "playwright-core";
import { concatList, requireFfmpeg, startScreencast } from "../readme/recorder.js";

const EVIDENCE_DIR = process.env["TABLE_CRAFT_EVIDENCE_DIR"];
const REPOSITORY_ROOT = resolve(import.meta.dirname, "../..");
const CONCAT_LIST = "frames.ffconcat";
const CLIP_FPS = 30;
/** Plays in a browser and a pull request as is; the evidence video re-encodes it anyway. */
const CLIP_ENCODING = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p"];
/** Even sizes, because yuv420p halves the chroma planes. */
const CLIP_FILTER = `fps=${String(CLIP_FPS)},scale=trunc(iw/2)*2:trunc(ih/2)*2`;
/** Long enough for a reviewer to follow a step, short enough that a clip stays under a minute. */
const DEFAULT_PAUSE_MS = 900;
/** A character per frame at 30 fps: reads as typing, and every frame changes, so the clip passes the motion check. */
const TYPING_DELAY_MS = 30;
const VIEWPORT_SCRIPT = "({ width: innerWidth, height: innerHeight })";

interface Viewport {
  readonly width: number;
  readonly height: number;
}

export interface Moment {
  readonly label: string;
  readonly at: number;
  readonly box?: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
}

export interface EvidenceClip {
  /** False when the run is not regenerating this plan's evidence: every method then only does the action. */
  readonly recording: boolean;
  /** Stamps the clip's current second, and `target`'s box when given. */
  moment(label: string, target?: Locator): Promise<void>;
  /** Holds the picture so a step reads in the clip; no wait when not recording. */
  pause(ms?: number): Promise<void>;
  /** Types visibly while recording, and fills at once otherwise. */
  type(target: Locator, text: string): Promise<void>;
  /** Ends the recording and writes the clip and its moments. */
  stop(): Promise<void>;
}

export type StartClip = (app: ElectronApplication, page: Page, name: string) => Promise<EvidenceClip>;

function planDirectory(plan: string): string | null {
  if (EVIDENCE_DIR === undefined || EVIDENCE_DIR === "" || basename(EVIDENCE_DIR) !== plan) return null;
  return resolve(REPOSITORY_ROOT, EVIDENCE_DIR);
}

function idleClip(): EvidenceClip {
  return {
    recording: false,
    moment: () => Promise.resolve(),
    pause: () => Promise.resolve(),
    type: (target, text) => target.fill(text),
    stop: () => Promise.resolve(),
  };
}

/** A clip for plan `plan`, recorded only while `TABLE_CRAFT_EVIDENCE_DIR` is `docs/evidence/<plan>`. */
export function evidenceClipFor(plan: string): StartClip {
  return async (app, page, name) => {
    const directory = planDirectory(plan);
    if (directory === null) return idleClip();
    requireFfmpeg();
    const screencast = await startScreencast(app, page);
    const startedAt = Date.now() / 1000;
    const moments: { label: string; wall: number; box?: Moment["box"] }[] = [];
    return {
      recording: true,
      async moment(label, target) {
        const wall = Date.now() / 1000;
        const bounds = target === undefined ? null : await target.boundingBox();
        moments.push({
          label,
          wall,
          ...(bounds === null
            ? {}
            : {
                box: {
                  x: Math.round(bounds.x),
                  y: Math.round(bounds.y),
                  w: Math.round(bounds.width),
                  h: Math.round(bounds.height),
                },
              }),
        });
      },
      pause: (ms = DEFAULT_PAUSE_MS) => page.waitForTimeout(ms),
      type: (target, text) => target.pressSequentially(text, { delay: TYPING_DELAY_MS }),
      async stop() {
        const endSeconds = Date.now() / 1000;
        const viewport = await page.evaluate<Viewport>(VIEWPORT_SCRIPT);
        const { frames, directory: frameDirectory } = await screencast.stop(name);
        try {
          const start = frames[0]?.timestamp ?? startedAt;
          const list = concatList(frames, endSeconds);
          writeFileSync(join(frameDirectory, CONCAT_LIST), list.script);
          mkdirSync(directory, { recursive: true });
          const clip = join(directory, `${name}.mp4`);
          execFileSync(
            "ffmpeg",
            [
              "-y",
              "-v",
              "error",
              "-f",
              "concat",
              "-safe",
              "0",
              "-i",
              CONCAT_LIST,
              "-vf",
              CLIP_FILTER,
              ...CLIP_ENCODING,
              clip,
            ],
            { cwd: frameDirectory, stdio: ["ignore", "ignore", "pipe"] },
          );
          const stamped: Moment[] = moments.map(({ label, wall, box }) => ({
            label,
            at: Number(Math.max(wall - start, 0).toFixed(2)),
            ...(box === undefined ? {} : { box }),
          }));
          writeFileSync(
            join(directory, `${name}.moments.json`),
            `${JSON.stringify({ clip: `${name}.mp4`, seconds: Number(list.seconds.toFixed(2)), viewport, moments: stamped }, null, 2)}\n`,
          );
        } finally {
          rmSync(frameDirectory, { recursive: true, force: true });
        }
      },
    };
  };
}
