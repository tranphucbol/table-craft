import { isPluginError, type SessionContext } from "@table-craft/plugin-api";
import type { LiveContext, OpenSession } from "@table-craft/desktop/engine/connection.js";
import { EngineFailure, messageOf, sessionBusy } from "@table-craft/desktop/engine/failures.js";
import type { SessionOption, SessionSetting } from "@table-craft/desktop/engine/protocol.js";
import { hasService, notDeclared, serviceOf } from "@table-craft/desktop/engine/services.js";

const CONTEXT_HINT = "Check the name, and that the session's role may use it.";

/**
 * The session's settings after a statement that may have changed one, such as `USE ROLE`
 * (decision 179); undefined when the plugin has none or the read fails, so the console keeps them.
 */
export async function contextOf(
  open: Pick<OpenSession, "session" | "capabilities">,
): Promise<readonly SessionSetting[] | undefined> {
  if (!open.capabilities.includes("sessionContext") || !hasService(open.session, "sessionContext")) {
    return undefined;
  }
  return serviceOf(open.session, "sessionContext")
    .settings()
    .catch(() => undefined);
}

/** Reads and sets one console's settings on its own session, never on another console's. */
export function sessionContextRunners(
  live: Pick<LiveContext, "sessionFor" | "reconnect" | "mustSettle" | "afterClose">,
) {
  async function onContext<T>(sessionId: string, use: (context: SessionContext) => Promise<T>): Promise<T> {
    const open = live.sessionFor(sessionId);
    if (!open.capabilities.includes("sessionContext")) throw notDeclared("sessionContext");
    if (open.lost !== null) await live.reconnect(sessionId, open);
    if (live.mustSettle(sessionId, open)) await live.afterClose(sessionId, open);
    try {
      return await use(serviceOf(open.session, "sessionContext"));
    } catch (cause) {
      if (isPluginError(cause) && cause.code === "sessionBusy") throw sessionBusy();
      throw new EngineFailure({ code: "statementFailed", message: messageOf(cause), hint: CONTEXT_HINT }, cause);
    }
  }

  return {
    contextSettings: (sessionId: string): Promise<readonly SessionSetting[]> =>
      onContext(sessionId, (context) => context.settings()),
    contextOptions: (sessionId: string, key: string): Promise<readonly SessionOption[]> =>
      onContext(sessionId, (context) => context.options(key)),
    setContext: (sessionId: string, key: string, value: string): Promise<readonly SessionSetting[]> =>
      onContext(sessionId, async (context) => {
        await context.set(key, value);
        return context.settings();
      }),
  };
}
