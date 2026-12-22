import type { BrowserWindowConstructorOptions, Point, TitleBarOverlayOptions } from "electron";
import {
  titleBarColor,
  type DensityTokens,
  type Theme,
  type WindowMaterial,
  type WindowStyle,
} from "@table-craft/desktop/appearance/themes.js";

const MAC_PLATFORM = "darwin";
const WINDOWS_PLATFORM = "win32";
/** Windows 11 22H2: the first build whose DWM draws Mica behind a window (`DWMSBT_MAINWINDOW`). */
const MICA_MIN_BUILD = 22621;
/** Fully transparent, so the OS material behind the window shows wherever the renderer does not paint. */
export const TRANSPARENT_WINDOW = "#00000000";
/** The traffic lights' left edge, AppKit's own margin for a titled window. */
const TRAFFIC_LIGHT_X = 12;
/** The traffic lights' height in points; measured off a `screencapture` of Electron 43 on macOS. */
const TRAFFIC_LIGHT_HEIGHT = 14;

export interface WindowChrome {
  readonly options: Pick<BrowserWindowConstructorOptions, "titleBarStyle" | "titleBarOverlay" | "trafficLightPosition">;
  /** What `setTitleBarOverlay` takes on Windows and Linux when the theme or density changes. */
  readonly overlay: TitleBarOverlayOptions | null;
  /** What `setWindowButtonPosition` takes on macOS when the density changes. */
  readonly trafficLights: Point | null;
}

export interface WindowChromeInput {
  readonly platform: NodeJS.Platform;
  readonly theme: Theme;
  readonly density: DensityTokens;
  readonly systemTitleBar: boolean;
  readonly windowStyle: WindowStyle;
  /** The OS draws a material behind the window, so the caption buttons' band stays clear. */
  readonly translucent?: boolean;
}

/**
 * The window's frame (decision 034): the main toolbar is the title bar, with the macOS traffic
 * lights centred in it or the Windows and Linux caption buttons drawn over its right end in the
 * toolbar's own colours. `systemTitleBar` frames the window as the OS would.
 */
export function windowChrome({
  platform,
  theme,
  density,
  systemTitleBar,
  windowStyle,
  translucent = false,
}: WindowChromeInput): WindowChrome {
  if (systemTitleBar) return { options: {}, overlay: null, trafficLights: null };
  const height = density.titleBarHeightPx;
  if (platform === MAC_PLATFORM) {
    const trafficLights = { x: TRAFFIC_LIGHT_X, y: Math.round((height - TRAFFIC_LIGHT_HEIGHT) / 2) };
    return {
      options: { titleBarStyle: "hiddenInset", trafficLightPosition: trafficLights },
      overlay: null,
      trafficLights,
    };
  }
  const overlay = {
    color: translucent ? TRANSPARENT_WINDOW : titleBarColor(theme, windowStyle),
    symbolColor: theme.colors.ink,
    height,
  };
  return { options: { titleBarStyle: "hidden", titleBarOverlay: overlay }, overlay, trafficLights: null };
}

export interface NativeMaterial {
  /** The macOS visual effect view behind the web contents, or none. */
  readonly vibrancy: "under-window" | "sidebar" | null;
  /** The Windows system backdrop, or none. */
  readonly backgroundMaterial: "mica" | "acrylic" | "none" | null;
}

export interface NativeMaterialInput {
  readonly platform: NodeJS.Platform;
  /** `os.release()`: on Windows `10.0.<build>`. */
  readonly osRelease: string;
  readonly material: WindowMaterial;
}

const MAC_VIBRANCY: Readonly<Record<WindowMaterial, NativeMaterial["vibrancy"]>> = {
  solid: null,
  subtle: "under-window",
  strong: "sidebar",
};

/** The vibrancy a macOS window is created with when it launches Solid, removed right after creation. */
const LAUNCH_VIBRANCY = "under-window";

const WINDOWS_BACKDROP: Readonly<Record<WindowMaterial, NativeMaterial["backgroundMaterial"]>> = {
  solid: "none",
  subtle: "mica",
  strong: "acrylic",
};

function windowsBuild(osRelease: string): number {
  return Number(osRelease.split(".")[2] ?? 0) || 0;
}

/**
 * What the OS draws behind the window for a material already resolved against the theme and the
 * OS's Reduce transparency (decision 184): under-window vibrancy for Subtle and the lighter sidebar
 * vibrancy for Strong on macOS, Mica for Subtle and Acrylic for Strong from Windows 11 22H2 on, since
 * under-window and Mica tint the desktop too heavily to show through. Linux and older Windows draw
 * nothing, and the window keeps its opaque frame colour, so the renderer's translucent frame composes
 * back to the frame.
 */
export function nativeMaterial({ platform, osRelease, material }: NativeMaterialInput): NativeMaterial {
  if (platform === MAC_PLATFORM) return { vibrancy: MAC_VIBRANCY[material], backgroundMaterial: null };
  if (platform === WINDOWS_PLATFORM && windowsBuild(osRelease) >= MICA_MIN_BUILD) {
    return { vibrancy: null, backgroundMaterial: WINDOWS_BACKDROP[material] };
  }
  return { vibrancy: null, backgroundMaterial: null };
}

/**
 * What a new window is created with, so the OS material can show at any time. Electron clears the
 * macOS window's own backing only when the window is created with vibrancy; vibrancy set later
 * draws under an opaque backing and the frame stays solid. So a macOS window is always created with
 * vibrancy, `active` whether or not it has focus, and a Solid one drops it right after creation.
 */
export function materialOptions(
  platform: NodeJS.Platform,
  native: NativeMaterial,
): Pick<BrowserWindowConstructorOptions, "vibrancy" | "visualEffectState" | "backgroundMaterial"> {
  if (platform === MAC_PLATFORM) return { vibrancy: native.vibrancy ?? LAUNCH_VIBRANCY, visualEffectState: "active" };
  if (native.backgroundMaterial !== null) return { backgroundMaterial: native.backgroundMaterial };
  return {};
}

/** Whether the OS draws a material behind the window, which then has to be transparent for it to show. */
export function drawsNativeMaterial(native: NativeMaterial): boolean {
  return native.vibrancy !== null || (native.backgroundMaterial !== null && native.backgroundMaterial !== "none");
}
