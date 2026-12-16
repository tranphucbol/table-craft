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
];
