import { SETTINGS_ACTION_IDS } from "@table-craft/desktop/renderer/actions/settingsActions.js";
import type { FeatureNotice } from "@table-craft/desktop/renderer/model/notices.js";

/**
 * Features the bell announces once to people updating from a release without them (plan 145
 * ruling 15). The pull request that ships a user-visible feature adds its entry; an entry leaves
 * two releases later (`RELEASING.md`).
 */
export const FEATURE_NOTICES: readonly FeatureNotice[] = [
  {
    id: "agent-proposed-datasources",
    title: "Let an agent set up a connection",
    body: "A connected agent can now propose a new data source or a fix to one, passwords included. TableCraft opens it as a draft in Data Sources; nothing is saved until you review it and choose Apply or OK, and agents start with Ask before reads on it.",
  },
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
];
