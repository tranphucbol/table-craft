import type { ActionContext } from "@table-craft/desktop/renderer/actions/context.js";
import { defineAction, type AnyAction } from "@table-craft/desktop/renderer/actions/registry.js";
import { switchBlocked } from "@table-craft/desktop/renderer/model/namespaceSwitcher.js";
import { canRun } from "@table-craft/desktop/renderer/state/consoles.js";
import { useSessionContext } from "@table-craft/desktop/renderer/state/sessionContext.js";

export const SESSION_CONTEXT_ACTION_IDS = {
  setSessionContext: "console.setSessionContext",
} as const;

/** The setting and the value picked in its toolbar dropdown. */
export interface SetSessionContextArgs {
  readonly key: string;
  readonly value: string;
}

const canSet = (context: ActionContext) =>
  context.console !== null &&
  context.console.sessionId !== null &&
  canRun(context.console.status) &&
  switchBlocked(context.console) === null;

/** The console's role and warehouse pickers, and any other setting a plugin lists (decision 179). */
export const SESSION_CONTEXT_ACTIONS: readonly AnyAction[] = [
  defineAction<SetSessionContextArgs>({
    id: SESSION_CONTEXT_ACTION_IDS.setSessionContext,
    title: "Set Session Setting",
    category: "Console",
    tabKind: "console",
    inPalette: false,
    available: (context) => context.capabilities.includes("sessionContext"),
    when: canSet,
    run: async (context, args) => {
      const session = context.console;
      if (session === null || session.sessionId === null) return;
      await useSessionContext.getState().set(session.datasourceId, session.sessionId, args.key, args.value);
    },
  }),
];
