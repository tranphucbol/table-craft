import { create } from "zustand";
import { bridge } from "@table-craft/desktop/renderer/bridge.js";
import { DEFAULT_SETTINGS } from "@table-craft/desktop/settings/settings.js";
import { stoppedStatus, type McpStatus } from "@table-craft/desktop/settings/mcp.js";

export interface McpStore {
  /** The MCP host's state as main relays it (plan 117). */
  readonly status: McpStatus;
  /** Whether the status bar chip's popover is open. */
  readonly popoverOpen: boolean;
  /**
   * Whether the approval dialog is open. It opens only from a click (decision 127): a write
   * waiting turns the chip amber and never takes focus on its own.
   */
  readonly approvalOpen: boolean;
  /** Whether the Agent Activity dialog is open. */
  readonly activityOpen: boolean;
  /**
   * Whether the approval dialog shows the statement laid out by the formatter (decision 167). It
   * holds for every request until the app quits; what runs is always the statement as sent.
   */
  readonly approvalFormatted: boolean;
  /** What the user is writing to the agent, by approval id; it outlives closing the dialog. */
  readonly notes: Readonly<Record<string, string>>;
  readonly changed: (status: McpStatus) => void;
  /** Keeps the draft; the request's wait stops while it has text and resumes once it is cleared. */
  readonly setNote: (approvalId: string, note: string) => void;
  readonly setPopover: (open: boolean) => void;
  readonly setApproval: (open: boolean) => void;
  readonly setActivity: (open: boolean) => void;
  readonly setApprovalFormatted: (formatted: boolean) => void;
}

const blank = (note: string | undefined) => (note?.trim() ?? "") === "";

export const useMcp = create<McpStore>()((set, get) => ({
  status: stoppedStatus(DEFAULT_SETTINGS.mcp.port),
  popoverOpen: false,
  approvalOpen: false,
  activityOpen: false,
  approvalFormatted: true,
  notes: {},
  changed: (status) =>
    set((previous) => {
      const waiting = new Set(status.approvals.map((approval) => approval.id));
      return {
        status,
        // Nothing left to answer, so the dialog does not sit empty over the window.
        approvalOpen: previous.approvalOpen && status.approvals.length > 0,
        notes: Object.fromEntries(Object.entries(previous.notes).filter(([id]) => waiting.has(id))),
      };
    }),
  setNote: (approvalId, note) => {
    const held = !blank(note);
    const changes = blank(get().notes[approvalId]) === held;
    set((previous) => ({ notes: { ...previous.notes, [approvalId]: note } }));
    if (changes) void bridge().mcpControl({ action: "hold", approvalId, held });
  },
  setPopover: (popoverOpen) => set({ popoverOpen }),
  setApproval: (approvalOpen) => set({ approvalOpen }),
  setActivity: (activityOpen) => set({ activityOpen }),
  setApprovalFormatted: (approvalFormatted) => set({ approvalFormatted }),
}));

/** Asks main for the MCP status once and follows it; returns the unsubscribe. */
export function installMcpState(): () => void {
  let live = true;
  void bridge()
    .mcpStatus()
    .then((answer) => {
      if (live && answer.ok) useMcp.getState().changed(answer.value);
    });
  const unsubscribe = bridge().onMcpStatus((status) => useMcp.getState().changed(status));
  return () => {
    live = false;
    unsubscribe();
  };
}
