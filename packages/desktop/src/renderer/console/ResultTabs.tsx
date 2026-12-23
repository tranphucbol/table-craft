import * as ContextMenu from "@radix-ui/react-context-menu";
import { useEffect, useRef, type KeyboardEvent, type ReactNode, type WheelEvent } from "react";
import { ACTION_IDS } from "@table-craft/desktop/renderer/actions/appActions.js";
import { invoke, registry, useActionEnabled } from "@table-craft/desktop/renderer/actions/index.js";
import { RESULT_TAB_ACTION_IDS } from "@table-craft/desktop/renderer/actions/resultTabActions.js";
import type { ServerMessage } from "@table-craft/desktop/engine/protocol.js";
import { ConsoleResult } from "@table-craft/desktop/renderer/console/ConsoleResult.js";
import { OutputLog } from "@table-craft/desktop/renderer/console/OutputLog.js";
import { PlanView } from "@table-craft/desktop/renderer/console/PlanView.js";
import {
  activeTabOf,
  OUTPUT_TAB,
  useConsoles,
  type ConsoleSession,
  type ConsoleTab,
} from "@table-craft/desktop/renderer/state/consoles.js";
import {
  serverMessagesTooltip,
  warningCount,
  warningsText,
} from "@table-craft/desktop/renderer/model/serverMessages.js";
import { CORNER_ISLAND_INSET, TEXT_TAB_ROW_INSET } from "@table-craft/desktop/renderer/shell/islands.js";
import { useIslands } from "@table-craft/desktop/renderer/state/settings.js";
import { ActionButton } from "@table-craft/desktop/renderer/ui/ActionButton.js";
import { cn } from "@table-craft/desktop/renderer/ui/cn.js";
import { TAB_FOCUS_RING } from "@table-craft/desktop/renderer/ui/focusRing.js";
import { MENU_CONTENT, MENU_ITEM, MENU_SEPARATOR } from "@table-craft/desktop/renderer/ui/menu.js";
import { REDUCED_ROW_TAB_STRIP, REDUCED_TAB, REDUCED_SELECTED_TAB } from "@table-craft/desktop/renderer/ui/reduced.js";
import { ACTION_ICONS, CloseIcon, WarningIcon } from "@table-craft/desktop/renderer/ui/icons.js";

const OUTPUT_TITLE = "Output";
const UNPIN_LABEL = "Unpin Result Tab";
export const HIDE_RESULTS_LABEL = "Hide Results";
const SELECTED_TAB = '[role="tab"][aria-selected="true"]';
const PRIMARY_BUTTON = 0;
const PinIcon = ACTION_ICONS.pin;

/** Delete, and the key a Mac keyboard prints as delete. */
const CLOSE_KEYS: ReadonlySet<string> = new Set(["Delete", "Backspace"]);
const NEXT_TAB_STEP: Readonly<Record<string, number>> = { ArrowRight: 1, ArrowLeft: -1 };

/** With the bar hidden, a mouse wheel's vertical turn is the only way it can reach the far tabs. */
function scrollTabsSideways(event: WheelEvent<HTMLDivElement>) {
  if (event.deltaX !== 0 || event.deltaY === 0) return;
  event.currentTarget.scrollLeft += event.deltaY;
}

function MenuItem({
  actionId,
  resultId,
  label,
}: {
  readonly actionId: string;
  readonly resultId?: string;
  readonly label?: string;
}) {
  const args = resultId === undefined ? undefined : { resultId };
  const enabled = useActionEnabled(actionId, args);
  return (
    <ContextMenu.Item disabled={!enabled} className={MENU_ITEM} onSelect={() => invoke(actionId, args)}>
      {label ?? registry.get(actionId)?.title}
    </ContextMenu.Item>
  );
}

function OutputMenu() {
  return (
    <>
      <MenuItem actionId={RESULT_TAB_ACTION_IDS.clearOutput} />
      <ContextMenu.Separator className={MENU_SEPARATOR} />
      <MenuItem actionId={RESULT_TAB_ACTION_IDS.closeAll} />
    </>
  );
}

function ResultMenu({ result }: { readonly result: ConsoleTab }) {
  return (
    <>
      <MenuItem actionId={RESULT_TAB_ACTION_IDS.close} resultId={result.id} />
      <MenuItem actionId={RESULT_TAB_ACTION_IDS.closeOthers} resultId={result.id} />
      <MenuItem actionId={RESULT_TAB_ACTION_IDS.closeAll} />
      <ContextMenu.Separator className={MENU_SEPARATOR} />
      <MenuItem actionId={ACTION_IDS.pinResult} resultId={result.id} label={result.pinned ? UNPIN_LABEL : undefined} />
    </>
  );
}

function TabButton({
  selected,
  title,
  kind,
  tooltip,
  menu,
  onSelect,
  onClose,
  onMenuClosed,
  children,
}: {
  readonly selected: boolean;
  readonly title: string;
  readonly kind?: ConsoleTab["kind"];
  readonly tooltip?: string;
  readonly menu: ReactNode;
  readonly onSelect: () => void;
  /** Absent on Output, which cannot close. */
  readonly onClose?: () => void;
  readonly onMenuClosed: (event: Event) => void;
  readonly children?: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (selected) element.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected]);
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          ref={element}
          role="tab"
          aria-selected={selected}
          data-active={selected || undefined}
          data-kind={kind}
          tabIndex={selected ? 0 : -1}
          title={tooltip}
          className={cn(
            "group flex h-full shrink-0 cursor-default items-center gap-1 border-r border-b-2 border-r-line px-gap",
            TAB_FOCUS_RING,
            REDUCED_TAB,
            selected
              ? "border-b-accent bg-canvas text-ink"
              : "border-b-transparent text-ink-muted hover:bg-hover data-[state=open]:bg-hover",
            selected && REDUCED_SELECTED_TAB,
          )}
          onMouseDown={(event) => {
            if (event.button === PRIMARY_BUTTON) onSelect();
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") onSelect();
            const modified = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
            if (onClose !== undefined && CLOSE_KEYS.has(event.key) && !modified) {
              event.preventDefault();
              onClose();
            }
          }}
        >
          {title}
          {children}
          {onClose === undefined ? null : (
            <button
              type="button"
              tabIndex={-1}
              aria-label={`Close ${title}`}
              className={cn(
                "flex size-icon items-center justify-center rounded hover:bg-hover hover:text-ink",
                !selected && "invisible group-hover:visible group-focus-within:visible group-data-[state=open]:visible",
              )}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={onClose}
            >
              <CloseIcon aria-hidden />
            </button>
          )}
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={MENU_CONTENT} onCloseAutoFocus={onMenuClosed}>
          {menu}
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  );
}

/** How many warnings the server left on the tab's statement, with each one in the tooltip (decision 066). */
function WarningBadge({ messages }: { readonly messages: readonly ServerMessage[] | undefined }) {
  const count = warningCount(messages);
  if (messages === undefined || count === 0) return null;
  return (
    <span
      role="status"
      aria-label={warningsText(count)}
      title={serverMessagesTooltip(messages)}
      data-testid="warning-badge"
      className="flex items-center gap-px text-warning tabular-nums"
    >
      <WarningIcon aria-hidden weight="fill" className="size-icon" />
      {count}
    </span>
  );
}

/** Clear Output while Output is selected, then Hide Results, outside the strip that scrolls. */
function StripCorner({ outputSelected }: { readonly outputSelected: boolean }) {
  const islands = useIslands();
  return (
    <div
      className={cn(
        "flex shrink-0 items-center gap-1 border-b border-line reduced:border-b-transparent",
        islands ? CORNER_ISLAND_INSET : "border-l px-1",
      )}
    >
      {outputSelected ? <ActionButton actionId={RESULT_TAB_ACTION_IDS.clearOutput} compact /> : null}
      <ActionButton
        actionId={RESULT_TAB_ACTION_IDS.toggleResults}
        compact
        icon="minimize"
        label={HIDE_RESULTS_LABEL}
        hint={HIDE_RESULTS_LABEL}
      />
    </div>
  );
}

/**
 * The console's lower half (plan 006 decision 10): `Output`, then a tab per row-returning
 * statement of the last run, or the plan of the last explain, plus any pinned ones, each with its
 * statement as tooltip.
 */
export function ResultTabs({ consoleId, session }: { readonly consoleId: string; readonly session: ConsoleSession }) {
  const showResult = useConsoles((state) => state.showResult);
  const strip = useRef<HTMLDivElement>(null);
  /** The tab a click or a key is closing; the focus it held goes to the tab selected after it. */
  const closing = useRef<string | null>(null);
  const active = activeTabOf(session);
  const tabIds = [OUTPUT_TAB, ...session.results.map((result) => result.id)];

  const focusSelected = () => strip.current?.querySelector<HTMLElement>(SELECTED_TAB)?.focus();

  useEffect(() => {
    if (closing.current === null || session.results.some((result) => result.id === closing.current)) return;
    closing.current = null;
    if (document.activeElement === document.body) focusSelected();
  }, [session.results]);

  const close = (resultId: string) => {
    closing.current = resultId;
    const onKept = () => {
      if (closing.current === resultId) closing.current = null;
    };
    invoke(RESULT_TAB_ACTION_IDS.close, { resultId, onKept });
  };

  /** A menu gives focus back to the tab it opened on, which its own command may have closed. */
  const menuClosed = (resultId: string) => (event: Event) => {
    const open = useConsoles.getState().consoles[consoleId]?.results.some((result) => result.id === resultId);
    if (open === true || resultId === OUTPUT_TAB) return;
    event.preventDefault();
    focusSelected();
  };

  const moveAlong = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = NEXT_TAB_STEP[event.key];
    if (step === undefined || !(event.target instanceof HTMLElement) || event.target.role !== "tab") return;
    event.preventDefault();
    const at = tabIds.indexOf(active?.id ?? OUTPUT_TAB);
    showResult(consoleId, tabIds[(at + step + tabIds.length) % tabIds.length] ?? OUTPUT_TAB);
    requestAnimationFrame(focusSelected);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 bg-panel">
        <div
          ref={strip}
          role="tablist"
          aria-label="Results"
          className={`flex h-row min-w-0 flex-1 scrollbar-none overflow-x-auto overflow-y-hidden border-b border-line reduced:border-b-transparent ${TEXT_TAB_ROW_INSET} ${REDUCED_ROW_TAB_STRIP}`}
          onWheel={scrollTabsSideways}
          onKeyDown={moveAlong}
        >
          <TabButton
            selected={active === null}
            title={OUTPUT_TITLE}
            menu={<OutputMenu />}
            onSelect={() => showResult(consoleId, OUTPUT_TAB)}
            onMenuClosed={menuClosed(OUTPUT_TAB)}
          />
          {session.results.map((result) => (
            <TabButton
              key={result.id}
              selected={active?.id === result.id}
              title={result.title}
              kind={result.kind}
              tooltip={result.sql}
              menu={<ResultMenu result={result} />}
              onSelect={() => showResult(consoleId, result.id)}
              onClose={() => close(result.id)}
              onMenuClosed={menuClosed(result.id)}
            >
              <WarningBadge messages={result.kind === "rows" ? result.messages : result.plan.messages} />
              <button
                type="button"
                tabIndex={-1}
                aria-label={result.pinned ? `Unpin ${result.title}` : `Pin ${result.title}`}
                aria-pressed={result.pinned}
                className={cn(
                  "flex items-center",
                  result.pinned ? "text-accent" : "text-ink-muted opacity-60 hover:opacity-100",
                )}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={() => {
                  showResult(consoleId, result.id);
                  invoke(ACTION_IDS.pinResult, { resultId: result.id });
                }}
              >
                <PinIcon aria-hidden weight={result.pinned ? "fill" : "regular"} className="size-icon" />
              </button>
            </TabButton>
          ))}
        </div>
        <StripCorner outputSelected={active === null} />
      </div>
      <div role="tabpanel" className="flex min-h-0 flex-1 flex-col">
        {active === null ? (
          <OutputLog entries={session.output} datasourceId={session.datasourceId} />
        ) : active.kind === "plan" ? (
          <PlanView key={active.id} consoleId={consoleId} plan={active} />
        ) : (
          <ConsoleResult key={active.id} consoleId={consoleId} session={session} result={active} />
        )}
      </div>
    </div>
  );
}
