import { definePlugin } from "@table-craft/plugin-api";
import { connectionSchema } from "./config.js";
import { CAPABILITIES, language } from "./language.js";
import { openSession } from "./session.js";

export default definePlugin({
  id: "snowflake",
  capabilities: CAPABILITIES,
  language,
  connectionSchema,
  connect: (config, options) => openSession(connectionSchema.parse(config), options),
});
