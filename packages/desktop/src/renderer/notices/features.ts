import type { FeatureNotice } from "@table-craft/desktop/renderer/model/notices.js";

/**
 * Features the bell announces once to people updating from a release without them (plan 145
 * ruling 15). The pull request that ships a user-visible feature adds its entry; an entry leaves
 * two releases later (`RELEASING.md`).
 */
export const FEATURE_NOTICES: readonly FeatureNotice[] = [
  {
    id: "postgres-shown-databases",
    title: "Show more PostgreSQL databases under one data source",
    body: "Right-click a PostgreSQL data source and pick Manage Shown Schemas… to list the other databases you can connect to. Each one you pick shows under the data source with its own session, using the data source's credentials and settings. Synchronize finds databases created since.",
  },
  {
    id: "snowflake",
    title: "Connect to Snowflake",
    body: "Add a Snowflake data source with a key pair, an access token or a password; the plugin downloads the first time you pick it. Each console picks its own role and warehouse from the toolbar, and the database tree reads without starting a warehouse.",
  },
];
