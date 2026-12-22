import { describe, expect, it } from "vitest";
import {
  BUILT_IN_THEMES,
  COMFORTABLE_DENSITY,
  frameColors,
  COMPACT_DENSITY,
  type Theme,
} from "@table-craft/desktop/appearance/themes.js";
import {
  drawsNativeMaterial,
  materialOptions,
  nativeMaterial,
  TRANSPARENT_WINDOW,
  windowChrome,
} from "@table-craft/desktop/main/chrome.js";

const DARK = BUILT_IN_THEMES.dark;
const SOLAR: Theme = {
  id: "user:solar",
  name: "Solar",
  colorScheme: "light",
  contrast: "aa",
  colors: { ...BUILT_IN_THEMES.light.colors, panel: "#fdf6e3", ink: "#586e75" },
};

describe("window chrome", () => {
  it("givenMac_whenChromeBuilt_thenHiddenInsetWithCentredLights", () => {
    const chrome = windowChrome({
      platform: "darwin",
      theme: DARK,
      density: COMFORTABLE_DENSITY,
      systemTitleBar: false,
      windowStyle: "classic",
    });

    expect(chrome.options).toEqual({ titleBarStyle: "hiddenInset", trafficLightPosition: { x: 12, y: 13 } });
    expect(chrome.trafficLights).toEqual({ x: 12, y: 13 });
    expect(chrome.overlay).toBeNull();
    expect(
      windowChrome({
        platform: "darwin",
        theme: DARK,
        density: COMPACT_DENSITY,
        systemTitleBar: false,
        windowStyle: "classic",
      }).trafficLights,
    ).toEqual({ x: 12, y: 9 });
  });

  it("givenWindows_whenChromeBuilt_thenOverlayUsesPanelAndInk", () => {
    for (const platform of ["win32", "linux"] as const) {
      const chrome = windowChrome({
        platform,
        theme: DARK,
        density: COMFORTABLE_DENSITY,
        systemTitleBar: false,
        windowStyle: "classic",
      });

      const overlay = { color: DARK.colors.panel, symbolColor: DARK.colors.ink, height: 40 };
      expect(chrome.options).toEqual({ titleBarStyle: "hidden", titleBarOverlay: overlay });
      expect(chrome.overlay).toEqual(overlay);
      expect(chrome.trafficLights).toBeNull();
    }
  });

  it("givenCompactDensity_whenChromeBuilt_thenOverlayIs32High", () => {
    const chrome = windowChrome({
      platform: "win32",
      theme: DARK,
      density: COMPACT_DENSITY,
      systemTitleBar: false,
      windowStyle: "classic",
    });

    expect(chrome.overlay?.height).toBe(32);
  });

  it("givenSystemTitleBar_whenChromeBuilt_thenNoChromeOptions", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      expect(
        windowChrome({
          platform,
          theme: DARK,
          density: COMFORTABLE_DENSITY,
          systemTitleBar: true,
          windowStyle: "classic",
        }),
      ).toEqual({
        options: {},
        overlay: null,
        trafficLights: null,
      });
    }
  });

  it("givenUserTheme_whenChromeBuilt_thenOverlayTakesItsPanel", () => {
    const chrome = windowChrome({
      platform: "linux",
      theme: SOLAR,
      density: COMFORTABLE_DENSITY,
      systemTitleBar: false,
      windowStyle: "classic",
    });

    expect(chrome.overlay).toEqual({ color: "#fdf6e3", symbolColor: "#586e75", height: 40 });
  });

  it("givenIslands_whenChromeBuilt_thenOverlayUsesFrame", () => {
    for (const theme of [DARK, BUILT_IN_THEMES.light]) {
      const chrome = windowChrome({
        platform: "win32",
        theme,
        density: COMFORTABLE_DENSITY,
        systemTitleBar: false,
        windowStyle: "islands",
      });

      expect(chrome.overlay?.color).toBe(frameColors(theme).frame);
    }
  });

  it("givenTranslucentWindow_whenChromeBuilt_thenOverlayIsClear", () => {
    const chrome = windowChrome({
      platform: "win32",
      theme: DARK,
      density: COMFORTABLE_DENSITY,
      systemTitleBar: false,
      windowStyle: "islands",
      translucent: true,
    });

    expect(chrome.overlay?.color).toBe(TRANSPARENT_WINDOW);
  });
});

describe("native material", () => {
  it("givenMac_whenMaterialChosen_thenSubtleUnderWindowAndStrongSidebarVibrancy", () => {
    for (const [material, vibrancy] of [
      ["subtle", "under-window"],
      ["strong", "sidebar"],
    ] as const) {
      const native = nativeMaterial({ platform: "darwin", osRelease: "25.0.0", material });

      expect(native).toEqual({ vibrancy, backgroundMaterial: null });
      expect(drawsNativeMaterial(native)).toBe(true);
    }
    expect(nativeMaterial({ platform: "darwin", osRelease: "25.0.0", material: "solid" }).vibrancy).toBeNull();
  });

  it("givenMacWindow_whenCreated_thenAlwaysWithActiveVibrancySoTheBackingStartsClear", () => {
    const strong = nativeMaterial({ platform: "darwin", osRelease: "25.0.0", material: "strong" });
    const solid = nativeMaterial({ platform: "darwin", osRelease: "25.0.0", material: "solid" });

    expect(materialOptions("darwin", strong)).toEqual({ vibrancy: "sidebar", visualEffectState: "active" });
    expect(materialOptions("darwin", solid)).toEqual({ vibrancy: "under-window", visualEffectState: "active" });
  });

  it("givenWindowsOrLinux_whenCreated_thenOnlyAnAvailableBackdrop", () => {
    const acrylic = nativeMaterial({ platform: "win32", osRelease: "10.0.22631", material: "strong" });
    const linux = nativeMaterial({ platform: "linux", osRelease: "6.8.0", material: "strong" });

    expect(materialOptions("win32", acrylic)).toEqual({ backgroundMaterial: "acrylic" });
    expect(materialOptions("linux", linux)).toEqual({});
  });

  it("givenWindows11_whenMaterialChosen_thenSubtleMicaAndStrongAcrylic", () => {
    for (const [material, backgroundMaterial] of [
      ["subtle", "mica"],
      ["strong", "acrylic"],
    ] as const) {
      const native = nativeMaterial({ platform: "win32", osRelease: "10.0.22631", material });

      expect(native).toEqual({ vibrancy: null, backgroundMaterial });
      expect(drawsNativeMaterial(native)).toBe(true);
    }
    expect(nativeMaterial({ platform: "win32", osRelease: "10.0.22631", material: "solid" })).toEqual({
      vibrancy: null,
      backgroundMaterial: "none",
    });
  });

  it("givenWindows10OrLinux_whenMaterialChosen_thenNothingNative", () => {
    for (const [platform, osRelease] of [
      ["win32", "10.0.19045"],
      ["linux", "6.8.0-45-generic"],
    ] as const) {
      const native = nativeMaterial({ platform, osRelease, material: "strong" });

      expect(native).toEqual({ vibrancy: null, backgroundMaterial: null });
      expect(drawsNativeMaterial(native)).toBe(false);
    }
  });
});
