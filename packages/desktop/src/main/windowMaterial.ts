import { release } from "node:os";
import { app, nativeTheme, type BrowserWindow } from "electron";
import {
  drawsNativeMaterial,
  nativeMaterial,
  TRANSPARENT_WINDOW,
  type NativeMaterial,
} from "@table-craft/desktop/main/chrome.js";
import { resolveMaterial, windowBackground, type Theme } from "@table-craft/desktop/appearance/themes.js";
import type { AppearanceSettings } from "@table-craft/desktop/settings/settings.js";

const MAC_PLATFORM = "darwin";
const WINDOWS_PLATFORM = "win32";
const DISABLE_PARTIAL_SWAP = "ui-disable-partial-swap";

/**
 * Where the OS draws a material the window is transparent, and Chromium's partial swap then blends
 * a repaint over the previous frame instead of replacing it: text that changed in the translucent
 * frame, such as the title, kept a faded copy of the old text (seen on macOS with Electron 43). A
 * full swap per frame clears it. Called before the app is ready, since Chromium reads it at launch.
 */
export function keepTranslucentRepaintsClean(): void {
  if (process.platform === MAC_PLATFORM || process.platform === WINDOWS_PLATFORM) {
    app.commandLine.appendSwitch(DISABLE_PARTIAL_SWAP);
  }
}

/** What the OS draws behind a window (decision 184), and the colour the window paints over it. */
export interface WindowBacking {
  readonly native: NativeMaterial;
  /** Clear where the OS draws a material, else the frame or the canvas. */
  readonly background: string;
  /** Whether the OS draws a material, so the Windows caption band must go clear too. */
  readonly translucent: boolean;
}

/** Resolves the material as the renderer does, with the OS's Reduce transparency from `nativeTheme`. */
export function windowBacking(theme: Theme, appearance: AppearanceSettings): WindowBacking {
  const material = resolveMaterial(appearance.windowMaterial, {
    theme,
    windowStyle: appearance.windowStyle,
    prefersReducedTransparency: nativeTheme.prefersReducedTransparency,
  });
  const native = nativeMaterial({ platform: process.platform, osRelease: release(), material });
  const translucent = drawsNativeMaterial(native);
  return {
    native,
    background: translucent ? TRANSPARENT_WINDOW : windowBackground(theme, appearance.windowStyle),
    translucent,
  };
}

/** Reapplying vibrancy on every settings change flashes the window, so each window keeps what it last got. */
const applied = new WeakMap<BrowserWindow, NativeMaterial>();

/** Paints the window's colour and, when it changed, asks the OS for its material. */
export function applyBacking(window: BrowserWindow, backing: WindowBacking): void {
  window.setBackgroundColor(backing.background);
  const { native } = backing;
  const last = applied.get(window);
  if (last?.vibrancy === native.vibrancy && last.backgroundMaterial === native.backgroundMaterial) return;
  applied.set(window, native);
  if (process.platform === MAC_PLATFORM) window.setVibrancy(native.vibrancy);
  else if (native.backgroundMaterial !== null) window.setBackgroundMaterial(native.backgroundMaterial);
}
