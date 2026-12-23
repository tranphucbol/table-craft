import type { ActionContext } from "@table-craft/desktop/renderer/actions/context.js";
import type { ResultArgs } from "@table-craft/desktop/renderer/actions/appActions.js";
import { defineAction, type AnyAction } from "@table-craft/desktop/renderer/actions/registry.js";
import { useConsoles } from "@table-craft/desktop/renderer/state/consoles.js";

export const RESULT_TAB_ACTION_IDS = {
  close: "result.close",
  closeOthers: "result.closeOthers",
  closeAll: "result.closeAll",
  clearOutput: "output.clear",
  toggleResults: "console.toggleResults",
} as const;

export interface CloseResultArgs extends ResultArgs {
  /** Called when the tab stays open, because its edits were kept or the console is running. */
  readonly onKept?: () => void;
}

/** The tab named by `args`, or the selected one; none while that is Output, which stays open. */
function closableTab(context: ActionContext, args: ResultArgs | undefined): string | null {
  const resultId = args?.resultId ?? context.console?.activeResult;
  return context.console?.results.find((result) => result.id === resultId)?.id ?? null;
}

function unpinnedTabs(context: ActionContext, except: string | null = null): readonly string[] {
  return (context.console?.results ?? [])
    .filter((result) => !result.pinned && result.id !== except)
    .map((result) => result.id);
}

async function closeTabs(context: ActionContext, resultIds: readonly string[]): Promise<boolean> {
  if (context.activeTab === null || resultIds.length === 0) return false;
  return useConsoles.getState().closeResults(context.activeTab.id, resultIds);
}

/** Closing the results of a console, clearing its Output and hiding the panel they share (decision 186). */
export const RESULT_TAB_ACTIONS: readonly AnyAction[] = [
  defineAction<CloseResultArgs | undefined>({
    id: RESULT_TAB_ACTION_IDS.close,
    title: "Close Result Tab",
    category: "Console",
    icon: "close",
    tabKind: "console",
    when: (context, args) => closableTab(context, args) !== null,
    run: async (context, args) => {
      const resultId = closableTab(context, args);
      if (resultId !== null && !(await closeTabs(context, [resultId]))) args?.onKept?.();
    },
  }),
  defineAction<ResultArgs | undefined>({
    id: RESULT_TAB_ACTION_IDS.closeOthers,
    title: "Close Other Result Tabs",
    category: "Console",
    tabKind: "console",
    when: (context, args) => {
      const kept = closableTab(context, args);
      return kept !== null && unpinnedTabs(context, kept).length > 0;
    },
    run: async (context, args) => {
      await closeTabs(context, unpinnedTabs(context, closableTab(context, args)));
    },
  }),
  defineAction({
    id: RESULT_TAB_ACTION_IDS.closeAll,
    title: "Close All Result Tabs",
    category: "Console",
    tabKind: "console",
    when: (context) => unpinnedTabs(context).length > 0,
    run: async (context) => {
      await closeTabs(context, unpinnedTabs(context));
    },
  }),
  defineAction({
    id: RESULT_TAB_ACTION_IDS.clearOutput,
    title: "Clear Output",
    category: "Console",
    icon: "delete",
    tabKind: "console",
    when: (context) => context.console !== null && context.console.output.length > 0,
    run: (context) => {
      if (context.activeTab !== null) useConsoles.getState().clearOutput(context.activeTab.id);
    },
  }),
  defineAction({
    id: RESULT_TAB_ACTION_IDS.toggleResults,
    title: "Show or Hide Results",
    category: "Console",
    icon: "resultsPanel",
    shortcut: "Mod+J",
    tabKind: "console",
    when: (context) => context.console !== null,
    run: (context) => {
      if (context.activeTab === null || context.console === null) return;
      useConsoles.getState().setResultsHidden(context.activeTab.id, !context.console.resultsHidden);
    },
  }),
];
