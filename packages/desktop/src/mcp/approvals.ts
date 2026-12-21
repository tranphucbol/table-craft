import type {
  ApprovalAnswer,
  ApprovalKind,
  ApprovalSubject,
  McpApprovalView,
  McpDatasourceProposalView,
} from "@table-craft/desktop/settings/mcp.js";

/** How long a request waits for the user before it is denied. */
export const APPROVAL_TIMEOUT_MS = 60_000;

export type ApprovalOutcome = "allowed" | "denied" | "handedOff" | "timedOut" | "noWindow" | "paused";

export const APPROVAL_REFUSALS: Readonly<Record<Exclude<ApprovalOutcome, "allowed">, string>> = {
  denied: "The user denied this statement in TableCraft.",
  handedOff:
    "The user took this statement into a TableCraft console to review and run it themselves; it did not run here.",
  timedOut: "Nobody answered in TableCraft in time, so the statement was denied.",
  noWindow: "TableCraft has no window open to ask the user, so the statement was denied.",
  paused: "Agents are paused in TableCraft.",
};

/** How a request ended, with what the user wrote to the agent when they denied it or took it over. */
export interface ApprovalSettlement {
  readonly outcome: ApprovalOutcome;
  readonly note: string | null;
}

/** Answers that may carry a note: the ones where nothing ran, so the agent needs to hear why. */
const NOTED_ANSWERS: readonly ApprovalAnswer[] = ["deny", "handOff"];

/** The refusal an agent reads, followed by the user's note when they wrote one. */
export function refusalText(refusal: string, note: string | null): string {
  return note === null ? refusal : `${refusal}\nThe user said: "${note}"`;
}

function noteOf(answer: ApprovalAnswer, note: string | undefined): string | null {
  const trimmed = note?.trim() ?? "";
  return trimmed === "" || !NOTED_ANSWERS.includes(answer) ? null : trimmed;
}

export interface ApprovalRequest {
  /** The MCP session asking; an "allow this kind" answer lasts as long as it does. */
  readonly sessionId: string;
  readonly clientName: string;
  readonly datasourceId: string;
  readonly datasourceName: string;
  readonly sql: string;
  readonly kind: ApprovalKind;
  readonly subject: ApprovalSubject;
  readonly database: number | null;
  readonly rerunRows?: number;
  readonly destructive: string | null;
  readonly reason: string | null;
  readonly allowable: boolean;
  /** For a `datasource` subject, what the agent proposed. */
  readonly proposal?: McpDatasourceProposalView;
  /** This request's own wait; absent, the host's. */
  readonly timeoutMs?: number;
}

/** Answers a window may give; a `datasource` proposal takes only `deny`, since Save approves it. */
const PROPOSAL_ANSWERS: readonly ApprovalAnswer[] = ["deny"];

type Granted = Pick<ApprovalRequest, "sessionId" | "datasourceId" | "kind" | "subject" | "allowable">;

export interface Approvals {
  /** Resolves once the user answers, the wait runs out, or nobody can answer. */
  request(request: ApprovalRequest): Promise<ApprovalSettlement>;
  /**
   * False when the id is not waiting any more, or the answer is not one its subject takes. `note`
   * reaches the agent only with `deny` or `handOff`.
   */
  answer(id: string, answer: ApprovalAnswer, note?: string): boolean;
  /**
   * Stops the request's wait while the user writes a note, or resumes it with the time that was left;
   * false when it is not waiting.
   */
  hold(id: string, held: boolean): boolean;
  /** Allows the `datasource` approval for the proposal, once main saved it; false when none waits. */
  settleProposal(proposalId: string): boolean;
  pending(): readonly McpApprovalView[];
  /** Whether an earlier "allow this kind" answer covers the statement. */
  allowedAlready(request: Granted): boolean;
  setWindows(open: boolean): void;
  setPaused(paused: boolean): void;
  forgetSession(sessionId: string): void;
}

export interface ApprovalsOptions {
  readonly onChange: () => void;
  readonly now?: () => number;
  readonly timeoutMs?: number;
  readonly setTimer?: (run: () => void, ms: number) => unknown;
  readonly clearTimer?: (timer: unknown) => void;
  /** A dialog opened for the request. */
  readonly onAsked?: (id: string, request: ApprovalRequest) => void;
  /** Every request's end, including those refused without asking, whose `id` is null. */
  readonly onSettled?: (
    request: ApprovalRequest,
    outcome: ApprovalOutcome,
    waitedMs: number,
    id: string | null,
    note: string | null,
  ) => void;
}

interface Waiting {
  readonly view: McpApprovalView;
  readonly request: ApprovalRequest;
  readonly askedAt: number;
  /** Null unless held: what was left of the wait when the user started writing. */
  readonly remaining: number | null;
  readonly timer: unknown;
  readonly settle: (settlement: ApprovalSettlement) => void;
}

function grantKey(request: Granted): string {
  const scope: ApprovalKind | "rerun" = request.subject === "rerun" ? "rerun" : request.kind;
  return JSON.stringify([request.sessionId, request.datasourceId, scope]);
}

export function createApprovals(options: ApprovalsOptions): Approvals {
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? APPROVAL_TIMEOUT_MS;
  const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const waiting = new Map<string, Waiting>();
  const granted = new Set<string>();
  let windows = false;
  let paused = false;
  let next = 0;

  function settle(id: string, outcome: ApprovalOutcome, note: string | null = null): void {
    const entry = waiting.get(id);
    if (entry === undefined) return;
    waiting.delete(id);
    if (entry.timer !== null) clearTimer(entry.timer);
    options.onSettled?.(entry.request, outcome, Math.max(0, now() - entry.askedAt), id, note);
    entry.settle({ outcome, note });
    options.onChange();
  }

  function refuse(request: ApprovalRequest, outcome: ApprovalOutcome): Promise<ApprovalSettlement> {
    options.onSettled?.(request, outcome, 0, null, null);
    return Promise.resolve({ outcome, note: null });
  }

  function settleAll(outcome: ApprovalOutcome): void {
    for (const id of [...waiting.keys()]) settle(id, outcome);
  }

  return {
    request(request) {
      if (paused) return refuse(request, "paused");
      if (!windows) return refuse(request, "noWindow");
      next += 1;
      const id = `approval-${String(next)}`;
      return new Promise<ApprovalSettlement>((resolve) => {
        const askedAt = now();
        const wait = request.timeoutMs ?? timeoutMs;
        const view: McpApprovalView = {
          id,
          clientName: request.clientName,
          datasourceId: request.datasourceId,
          datasourceName: request.datasourceName,
          sql: request.sql,
          kind: request.kind,
          subject: request.subject,
          database: request.database,
          ...(request.rerunRows === undefined ? {} : { rerunRows: request.rerunRows }),
          destructive: request.destructive,
          reason: request.reason,
          deadline: askedAt + wait,
          held: false,
          allowable: request.allowable,
          ...(request.proposal === undefined ? {} : { proposal: request.proposal }),
        };
        const timer = setTimer(() => settle(id, "timedOut"), wait);
        waiting.set(id, { view, request, askedAt, remaining: null, timer, settle: resolve });
        options.onAsked?.(id, request);
        options.onChange();
      });
    },
    answer(id, answer, note) {
      const entry = waiting.get(id);
      if (entry === undefined) return false;
      if (entry.request.subject === "datasource" && !PROPOSAL_ANSWERS.includes(answer)) return false;
      if (answer === "allowKind" && entry.request.allowable) {
        granted.add(grantKey(entry.request));
      }
      settle(id, answer === "deny" ? "denied" : answer === "handOff" ? "handedOff" : "allowed", noteOf(answer, note));
      return true;
    },
    hold(id, held) {
      const entry = waiting.get(id);
      if (entry === undefined) return false;
      if (entry.view.held === held) return true;
      if (entry.timer !== null) clearTimer(entry.timer);
      const remaining = Math.max(0, entry.view.deadline - now());
      if (held) {
        waiting.set(id, { ...entry, timer: null, remaining, view: { ...entry.view, held } });
      } else {
        const resumed = entry.remaining ?? remaining;
        const timer = setTimer(() => settle(id, "timedOut"), resumed);
        waiting.set(id, { ...entry, timer, remaining: null, view: { ...entry.view, held, deadline: now() + resumed } });
      }
      options.onChange();
      return true;
    },
    settleProposal(proposalId) {
      for (const [id, entry] of waiting) {
        if (entry.request.subject === "datasource" && entry.request.proposal?.id === proposalId) {
          settle(id, "allowed");
          return true;
        }
      }
      return false;
    },
    pending: () => [...waiting.values()].map((entry) => entry.view),
    allowedAlready: (request) => request.allowable && granted.has(grantKey(request)),
    setWindows(open) {
      windows = open;
      if (!open) settleAll("noWindow");
    },
    setPaused(value) {
      paused = value;
      if (value) settleAll("paused");
    },
    forgetSession(sessionId) {
      for (const key of [...granted]) {
        if ((JSON.parse(key) as string[])[0] === sessionId) granted.delete(key);
      }
      for (const [id, entry] of [...waiting]) if (entry.request.sessionId === sessionId) settle(id, "denied");
    },
  };
}
