import type { ConnectionContext } from "@table-craft/desktop/engine/connection.js";
import type { RoutesFor } from "@table-craft/desktop/engine/routes/types.js";
import { sessionContextRunners } from "@table-craft/desktop/engine/sessionContext.js";

export function sessionContextRoutes(connection: ConnectionContext): RoutesFor<"sessionContext"> {
  const { contextSettings, contextOptions, setContext } = sessionContextRunners(connection);
  return {
    "sessionContext.settings": ({ sessionId }) => contextSettings(sessionId),
    "sessionContext.options": ({ sessionId, key }) => contextOptions(sessionId, key),
    "sessionContext.set": ({ sessionId, key, value }) => setContext(sessionId, key, value),
  };
}
