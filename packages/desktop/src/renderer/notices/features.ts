import { SETTINGS_ACTION_IDS } from "@table-craft/desktop/renderer/actions/settingsActions.js";
import type { FeatureNotice } from "@table-craft/desktop/renderer/model/notices.js";

/**
 * Features the bell announces once to people updating from a release without them (plan 145
 * ruling 15). The pull request that ships a user-visible feature adds its entry; an entry leaves
 * two releases later (`RELEASING.md`).
 */
export const FEATURE_NOTICES: readonly FeatureNotice[] = [
  {
    id: "reduce-borders",
    title: "Fewer borders",
    body: "Tab strips, toolbars and the result grid now draw fewer and softer lines, and the active tab is a filled shape. To get every line back, clear Reduce borders in Settings, Appearance. High contrast always keeps every border.",
    action: { label: "Open Settings", actionId: SETTINGS_ACTION_IDS.show, args: { page: "appearance" } },
  },
  {
    id: "window-material",
    title: "Window material",
    body: "On macOS and Windows 11 the window frame lets the desktop show through, and menus and Find Action blur what is behind them. Choose Strong, Subtle or Solid in Settings, Appearance.",
    action: { label: "Open Settings", actionId: SETTINGS_ACTION_IDS.show, args: { page: "appearance" } },
  },
  {
    id: "results-panel-controls",
    title: "Close and hide results",
    body: "Hover a result tab and click its ✕ to close it, and use Clear Output on the Output tab to empty it. Hide Results, or Ctrl+J (⌘J on macOS), gives the editor the whole console. Run a statement and the results come back.",
  },
];
