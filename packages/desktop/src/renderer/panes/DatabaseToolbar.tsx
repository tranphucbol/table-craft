import type { Ref } from "react";
import { ACTION_IDS } from "@table-craft/desktop/renderer/actions/appActions.js";
import { invoke, registry, useActionEnabled } from "@table-craft/desktop/renderer/actions/index.js";
import { useShortcut } from "@table-craft/desktop/renderer/actions/shortcuts.js";
import { ICON_BUTTON_ROW_INSET } from "@table-craft/desktop/renderer/shell/islands.js";
import { useIslands } from "@table-craft/desktop/renderer/state/settings.js";
import { cn } from "@table-craft/desktop/renderer/ui/cn.js";
import { ICON_BUTTON } from "@table-craft/desktop/renderer/ui/iconButtonClasses.js";
import { ACTION_ICONS, DatabaseIcon } from "@table-craft/desktop/renderer/ui/icons.js";
import { Tooltip } from "@table-craft/desktop/renderer/ui/Tooltip.js";

const TOOLBAR_ACTIONS = [
  ACTION_IDS.newDatasource,
  ACTION_IDS.datasourceProperties,
  ACTION_IDS.synchronize,
  ACTION_IDS.connect,
  ACTION_IDS.disconnect,
  ACTION_IDS.newConsole,
  ACTION_IDS.collapseAll,
] as const;

function ToolbarButton({ actionId }: { readonly actionId: string }) {
  const enabled = useActionEnabled(actionId);
  const shortcut = useShortcut(actionId);
  const action = registry.get(actionId);
  if (action === undefined) return null;
  const Icon = action.icon === undefined ? DatabaseIcon : ACTION_ICONS[action.icon];
  return (
    <Tooltip label={action.title} shortcut={shortcut} side="bottom">
      <button
        type="button"
        aria-label={action.title}
        disabled={!enabled}
        className={cn(ICON_BUTTON, "disabled:hover:bg-transparent")}
        onClick={() => invoke(actionId)}
      >
        <Icon aria-hidden className="size-icon" />
      </button>
    </Tooltip>
  );
}

/** The Database tool window's toolbar: sticky at the top of the tree's scroller, frosted over the rows passing beneath. */
export function DatabaseToolbar({ ref }: { readonly ref: Ref<HTMLDivElement> }) {
  const islands = useIslands();
  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Database toolbar"
      className={cn("sticky top-0 z-10 flex items-center gap-1 frosted-bar", islands ? ICON_BUTTON_ROW_INSET : "px-1")}
    >
      {TOOLBAR_ACTIONS.map((actionId) => (
        <ToolbarButton key={actionId} actionId={actionId} />
      ))}
    </div>
  );
}
