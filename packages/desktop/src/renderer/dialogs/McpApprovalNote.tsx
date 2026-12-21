import { useId, type KeyboardEvent } from "react";
import { countdown } from "@table-craft/desktop/renderer/model/mcp.js";
import { useMcp } from "@table-craft/desktop/renderer/state/mcp.js";
import { FIELD_CLASS } from "@table-craft/desktop/renderer/ui/fieldClasses.js";
import { cn } from "@table-craft/desktop/renderer/ui/cn.js";
import { useClock } from "@table-craft/desktop/renderer/ui/useClock.js";
import { APPROVAL_NOTE_MAX, type McpApprovalView } from "@table-craft/desktop/settings/mcp.js";

/**
 * `h-row` would hold it to one line; it grows with the text up to a few lines, then scrolls. A line
 * is the row less the 1px border and 1px padding on each side, so one line fills the row exactly:
 * any taller and the field overflows its own min height and shows a scrollbar for a single line.
 */
const NOTE_CLASS = cn(
  FIELD_CLASS,
  "h-auto max-h-24 min-h-row resize-none py-px leading-[calc(var(--spacing-row)-4px)] field-sizing-content",
);

const NOTE_LABEL = "Note to the agent";
const HELD_LABEL = "Waiting for you";

/** "Deny", or "Deny and send note" once there is a note: the button says what reaches the agent. */
export function denyLabel(verb: string, note: string): string {
  return note === "" ? verb : `${verb} and send note`;
}

/** The draft for one request, trimmed; empty when the user wrote nothing. */
export function useApprovalNote(approvalId: string): string {
  return useMcp((state) => state.notes[approvalId]?.trim() ?? "");
}

/** The time left before the request is refused, or that it waits while the user writes a note. */
export function ApprovalWait({
  approval,
  prefix,
  testId,
  className,
}: {
  readonly approval: McpApprovalView;
  readonly prefix: string;
  readonly testId: string;
  readonly className?: string;
}) {
  const now = useClock();
  return (
    <span data-testid={testId} className={cn(approval.held ? "text-ink" : "text-ink-muted", className)}>
      {approval.held ? HELD_LABEL : `${prefix} ${countdown(approval.deadline, now)}`}
    </span>
  );
}

/**
 * What the user tells the agent with a denial, so it can change course instead of guessing. Enter
 * denies, as Deny holds focus otherwise; Shift+Enter starts a new line.
 */
export function ApprovalNote({
  approvalId,
  placeholder,
  onDeny,
  inline = false,
}: {
  readonly approvalId: string;
  readonly placeholder: string;
  readonly onDeny: () => void;
  readonly inline?: boolean;
}) {
  const id = useId();
  const note = useMcp((state) => state.notes[approvalId] ?? "");
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    onDeny();
  };
  return (
    <div className={inline ? "flex min-w-0 flex-1 items-center gap-gap" : "flex flex-col gap-1"}>
      <label htmlFor={id} className={inline ? "shrink-0" : undefined}>
        {NOTE_LABEL}
      </label>
      <textarea
        id={id}
        data-testid="mcp-approval-note"
        rows={1}
        maxLength={APPROVAL_NOTE_MAX}
        placeholder={placeholder}
        className={cn(NOTE_CLASS, inline && "flex-1")}
        value={note}
        onChange={(event) => useMcp.getState().setNote(approvalId, event.target.value)}
        onKeyDown={onKeyDown}
      />
    </div>
  );
}
