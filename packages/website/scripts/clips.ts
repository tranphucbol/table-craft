import { resolve } from "node:path";

export const MEDIA_DIRECTORY = resolve(import.meta.dirname, "../media");

/** README media scenes (`test/readme/*.media.test.ts`) the landing page plays as video. */
export const WEBSITE_CLIPS = [
  "how-it-works",
  "completion",
  "grid",
  "table-editor",
  "explain",
  "diagram",
  "themes",
] as const;
export type WebsiteClip = (typeof WEBSITE_CLIPS)[number];

export const CLIP_WIDTH_PX = 1600;
const CLIP_FPS = 30;
/** CRF 28 keeps a 12-second scene near 160 KB with the console's text still crisp at 1600 px. */
const CLIP_CRF = 28;
const POSTER_QUALITY = 3;
const LAST_FRAME_SEEK = "-0.2";

/**
 * Where a clip's poster is taken, in seconds, when its last frame is not the one to show. The hero's
 * scene opens on an empty window and ends in the table editor; 11.2 s is its query with the result.
 */
export const POSTER_SECONDS: Partial<Record<WebsiteClip, number>> = { "how-it-works": 11.2 };

export const clipFile = (clip: string): string => `${clip}.mp4`;
export const posterFile = (clip: string): string => `${clip}.jpg`;

export function encodeArguments(input: string, output: string): string[] {
  return [
    "-y",
    "-v",
    "error",
    "-i",
    input,
    "-an",
    "-vf",
    `fps=${String(CLIP_FPS)},scale=${String(CLIP_WIDTH_PX)}:-2:flags=lanczos`,
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    String(CLIP_CRF),
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    output,
  ];
}

/** The poster is the frame at `seconds`, or the clip's last frame without it. */
export function posterArguments(input: string, output: string, seconds?: number): string[] {
  const seek = seconds === undefined ? ["-sseof", LAST_FRAME_SEEK] : ["-ss", String(seconds)];
  return [
    "-y",
    "-v",
    "error",
    ...seek,
    "-i",
    input,
    "-frames:v",
    "1",
    "-vf",
    `scale=${String(CLIP_WIDTH_PX)}:-2:flags=lanczos`,
    "-q:v",
    String(POSTER_QUALITY),
    "-update",
    "1",
    output,
  ];
}
