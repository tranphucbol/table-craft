import {
  DEFAULT_FONTS,
  DENSITIES,
  ELEVATION,
  frameColors,
  materialTokens,
  resolveMaterial,
  type Appearance,
  type FontToken,
  type Theme,
} from "@table-craft/desktop/appearance/themes.js";
import type { ContrastLevel } from "@table-craft/desktop/appearance/contrast.js";
import { MOTION, resolveMotion } from "@table-craft/desktop/appearance/motion.js";
import type { FontSetting, Settings } from "@table-craft/desktop/settings/settings.js";

export * from "@table-craft/desktop/appearance/themes.js";

const HIGH_CONTRAST_LEVEL: ContrastLevel = "aaa";

/** A high contrast theme keeps every line under Reduce borders: there the line separates, not the tone step. */
export function canReduceBorders(theme: Theme): boolean {
  return theme.contrast !== HIGH_CONTRAST_LEVEL;
}

function quoteFamily(family: string): string {
  return `"${family.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** A chosen family goes ahead of the built-in stack, so a font that is gone falls back to it. */
export function fontStack(family: string | null, builtIn: string): string {
  return family === null ? builtIn : `${quoteFamily(family)}, ${builtIn}`;
}

function fontOf(setting: FontSetting, builtIn: FontToken): FontToken {
  return { family: fontStack(setting.family, builtIn.family), sizePx: setting.sizePx };
}

/** The OS preferences the appearance follows beyond the theme. */
export interface AppearanceSystem {
  readonly prefersReducedMotion: boolean;
  readonly prefersReducedTransparency?: boolean;
}

/** The tokens the settings, the resolved theme and the OS's motion and transparency preferences draw with. */
export function appearanceOf(settings: Settings, theme: Theme, system: AppearanceSystem): Appearance {
  const { fonts, density, motion, windowStyle, reduceBorders, windowMaterial } = settings.appearance;
  const material = resolveMaterial(windowMaterial, {
    theme,
    windowStyle,
    prefersReducedTransparency: system.prefersReducedTransparency ?? false,
  });
  return {
    colors: theme.colors,
    windowStyle,
    reduceBorders: reduceBorders && canReduceBorders(theme),
    frame: frameColors(theme),
    material: materialTokens(material, theme.colorScheme),
    elevation: ELEVATION[theme.colorScheme],
    fonts: {
      ui: fontOf(fonts.ui, DEFAULT_FONTS.ui),
      editor: fontOf(fonts.editor, DEFAULT_FONTS.editor),
      grid: fontOf(fonts.grid, DEFAULT_FONTS.grid),
    },
    density: DENSITIES[density],
    motion: MOTION[resolveMotion(motion, system.prefersReducedMotion)],
  };
}
