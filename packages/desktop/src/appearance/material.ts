/**
 * The Window material setting (decision 184): how much of the desktop shows through the window
 * frame and what floats over the window. The islands stay opaque in every material; only the
 * frame, menus and Find Action let the desktop or the content behind them through. Pure and
 * shared by main and the renderer.
 */
import type { ContrastLevel } from "./contrast.js";
import type { WindowStyle } from "./islands.js";
import type { ColorScheme } from "./themes.js";

export const WINDOW_MATERIALS = ["solid", "subtle", "strong"] as const;

export type WindowMaterial = (typeof WINDOW_MATERIALS)[number];

export function isWindowMaterial(value: unknown): value is WindowMaterial {
  return (WINDOW_MATERIALS as readonly unknown[]).includes(value);
}

export interface MaterialTokens {
  /** The material in force, after the fallbacks of `resolveMaterial`. */
  readonly material: WindowMaterial;
  /** Opacity of the frame over the OS material behind the window. */
  readonly frameAlpha: number;
  /** Opacity of menus, dropdowns and popovers over the window behind them. */
  readonly menuAlpha: number;
  readonly menuBlurPx: number;
  /** Opacity of Find Action over the window behind it. */
  readonly paletteAlpha: number;
  readonly paletteBlurPx: number;
  /** Text on the frame reads in `ink`: a bright desktop behind a 35 % frame washes `inkMuted` out. */
  readonly frameFullInk: boolean;
}

const SOLID: MaterialTokens = {
  material: "solid",
  frameAlpha: 1,
  menuAlpha: 1,
  menuBlurPx: 0,
  paletteAlpha: 1,
  paletteBlurPx: 0,
  frameFullInk: false,
};

const MENU_BLUR_PX = 12;
const PALETTE_BLUR_PX = 16;

/**
 * Subtle is the Fluent and macOS norm: just enough of the desktop to tint the frame, so the dark
 * scheme holds `inkMuted` at AA on the frame over a white desktop (4.49:1 at 98 %, 4.17:1 at
 * 90 %). Light can go further, since dark text loses little over a light desktop.
 */
const SUBTLE: Readonly<Record<ColorScheme, MaterialTokens>> = {
  dark: {
    material: "subtle",
    frameAlpha: 0.98,
    menuAlpha: 0.99,
    menuBlurPx: MENU_BLUR_PX,
    paletteAlpha: 0.96,
    paletteBlurPx: PALETTE_BLUR_PX,
    frameFullInk: false,
  },
  light: {
    material: "subtle",
    frameAlpha: 0.96,
    menuAlpha: 0.94,
    menuBlurPx: MENU_BLUR_PX,
    paletteAlpha: 0.94,
    paletteBlurPx: PALETTE_BLUR_PX,
    frameFullInk: false,
  },
};

const STRONG: MaterialTokens = {
  material: "strong",
  frameAlpha: 0.35,
  menuAlpha: 0.75,
  menuBlurPx: MENU_BLUR_PX,
  paletteAlpha: 0.65,
  paletteBlurPx: PALETTE_BLUR_PX,
  frameFullInk: true,
};

export function materialTokens(material: WindowMaterial, colorScheme: ColorScheme): MaterialTokens {
  if (material === "subtle") return SUBTLE[colorScheme];
  return material === "strong" ? STRONG : SOLID;
}

const HIGH_CONTRAST_LEVEL: ContrastLevel = "aaa";

/** A high contrast theme and the Classic style, whose bars sit on the canvas, stay solid. */
export function canUseMaterial(theme: { readonly contrast: ContrastLevel }, windowStyle: WindowStyle): boolean {
  return windowStyle === "islands" && theme.contrast !== HIGH_CONTRAST_LEVEL;
}

export interface MaterialContext {
  readonly theme: { readonly contrast: ContrastLevel };
  readonly windowStyle: WindowStyle;
  /** The OS's Reduce transparency (macOS) or Transparency effects off (Windows). */
  readonly prefersReducedTransparency: boolean;
}

/** The material the window draws: the chosen one, or Solid where it cannot apply. The setting keeps the choice. */
export function resolveMaterial(choice: WindowMaterial, context: MaterialContext): WindowMaterial {
  if (context.prefersReducedTransparency || !canUseMaterial(context.theme, context.windowStyle)) return "solid";
  return choice;
}

const FULL_ALPHA = 1;
const ALPHA_CHANNEL_MAX = 255;
const HEX_RADIX = 16;
const SHORT_HEX = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i;

/** `#rrggbb` with an alpha channel appended; an opaque alpha leaves the colour as it is. */
export function withAlpha(hex: string, alpha: number): string {
  if (alpha >= FULL_ALPHA) return hex;
  const full = hex.replace(SHORT_HEX, "#$1$1$2$2$3$3");
  const channel = Math.round(Math.max(0, alpha) * ALPHA_CHANNEL_MAX)
    .toString(HEX_RADIX)
    .padStart(2, "0");
  return `${full}${channel}`;
}
