import * as Dialog from "@radix-ui/react-dialog";
import { invoke } from "@table-craft/desktop/renderer/actions/index.js";
import { MCP_ACTION_IDS, type ApprovalAnswerArgs } from "@table-craft/desktop/renderer/actions/mcpActions.js";
import { Button, FIELD_GRID_CLASS, FieldRow } from "@table-craft/desktop/renderer/dialogs/parts.js";
import {
  ApprovalNote,
  ApprovalWait,
  denyLabel,
  useApprovalNote,
} from "@table-craft/desktop/renderer/dialogs/McpApprovalNote.js";
import { pluginOf, useDatasources } from "@table-craft/desktop/renderer/state/datasources.js";
import { useMcp } from "@table-craft/desktop/renderer/state/mcp.js";
import { cn } from "@table-craft/desktop/renderer/ui/cn.js";
import {
  AGENT_ACCESS_LABELS,
  type McpApprovalView,
  type McpDatasourceProposalView,
} from "@table-craft/desktop/settings/mcp.js";

const PROPOSED_ACCESS_LABEL = AGENT_ACCESS_LABELS.askReads;
const SECRET_SUPPLIED = "supplied by the agent, hidden";
const DEFAULT_VALUE = "default";
const NOTE_EXAMPLE = "Use the existing reporting connection";

function titleOf(approval: McpApprovalView, proposal: McpDatasourceProposalView): string {
  return proposal.action === "update"
    ? `${approval.clientName} proposes a change to ${approval.datasourceName}`
    : `${approval.clientName} proposes a new data source`;
}

/** "Host = db.internal", one per proposed setting, labelled as the form labels them. */
function settingLines(proposal: McpDatasourceProposalView, labelOf: (key: string) => string): readonly string[] {
  const values = Object.entries(proposal.config).map(
    ([key, value]) => `${labelOf(key)} = ${value === null ? DEFAULT_VALUE : String(value)}`,
  );
  const secrets = proposal.secretKeys.map((key) => `${labelOf(key)}: ${SECRET_SUPPLIED}`);
  return [...values, ...secrets];
}

function answer(approvalId: string, args: ApprovalAnswerArgs["answer"]) {
  return invoke(MCP_ACTION_IDS.answer, { approvalId, answer: args } satisfies ApprovalAnswerArgs);
}

/**
 * An agent's proposed data source in the approval dialog (decision 180). There is no Allow: the user
 * reviews it in Data Sources, and only saving it there answers the agent.
 */
export function ProposalRequest({
  approval,
  proposal,
  of,
}: {
  readonly approval: McpApprovalView;
  readonly proposal: McpDatasourceProposalView;
  readonly of: number;
}) {
  const plugin = useDatasources((state) => pluginOf(state.plugins, proposal.pluginId));
  const note = useApprovalNote(approval.id);
  const labelOf = (key: string) => plugin?.fields.find((field) => field.key === key)?.label ?? key;
  const lines = settingLines(proposal, labelOf);
  const deny = () => void answer(approval.id, "deny");
  return (
    <div className="flex flex-col gap-gap p-gap">
      <Dialog.Title className="font-semibold">
        {titleOf(approval, proposal)}
        {of > 1 ? <span className="font-normal text-ink-muted"> · 1 of {String(of)}</span> : null}
      </Dialog.Title>
      <div className={FIELD_GRID_CLASS}>
        <FieldRow label="Name">
          <span data-testid="mcp-approval-datasource" className="truncate">
            {proposal.name}
          </span>
        </FieldRow>
        <FieldRow label="Plugin">
          <span className="truncate">{proposal.pluginName}</span>
        </FieldRow>
        {proposal.folder === undefined || proposal.folder === null ? null : (
          <FieldRow label="Folder">
            <span className="truncate">{proposal.folder}</span>
          </FieldRow>
        )}
        <FieldRow label="Settings">
          <ul data-testid="mcp-proposal-settings" className="min-w-0 font-grid wrap-anywhere select-text">
            {lines.length === 0 ? <li className="font-sans text-ink-muted">None</li> : null}
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </FieldRow>
        {proposal.action === "create" ? (
          <FieldRow label="Agent access">
            <span className="text-ink-muted">{PROPOSED_ACCESS_LABEL}; change it while you review</span>
          </FieldRow>
        ) : null}
        <FieldRow label="Agent says">
          <span className={cn("min-w-0 wrap-anywhere", approval.reason === null ? "text-ink-muted" : "italic")}>
            {approval.reason ?? "Nothing"}
          </span>
        </FieldRow>
      </div>
      <p className="text-ink-muted">Nothing is saved until you review it in Data Sources and choose Apply or OK.</p>
      <ApprovalNote approvalId={approval.id} placeholder={NOTE_EXAMPLE} onDeny={deny} />
      <div className="flex items-center gap-gap">
        <ApprovalWait
          approval={approval}
          prefix="The agent stops waiting in"
          testId="mcp-approval-countdown"
          className="flex-1"
        />
        <Button autoFocus data-testid="mcp-deny" onClick={deny}>
          {denyLabel("Deny", note)}
        </Button>
        <Button
          variant="primary"
          data-testid="mcp-review-proposal"
          onClick={() => invoke(MCP_ACTION_IDS.reviewProposal, approval.id)}
        >
          Review in Data Sources…
        </Button>
      </div>
    </div>
  );
}

/**
 * Above a proposed draft in Data Sources while its agent waits. Once the agent stops waiting the banner
 * goes and the draft stays as the user's own.
 */
export function ProposalBanner({
  proposalId,
  onDiscard,
}: {
  readonly proposalId: string;
  readonly onDiscard: () => void;
}) {
  const approval = useMcp((state) => state.status.approvals.find((pending) => pending.proposal?.id === proposalId));
  const note = useMcp((state) => (approval === undefined ? "" : (state.notes[approval.id]?.trim() ?? "")));
  if (approval === undefined) return null;
  const change = approval.proposal?.action === "update";
  const discard = () => {
    void answer(approval.id, "deny");
    onDiscard();
  };
  return (
    <div
      role="status"
      data-testid="proposal-banner"
      className="flex shrink-0 flex-col gap-1 border-b border-line bg-warning/15 px-gap py-1"
    >
      <div className="flex items-center gap-gap">
        <span className="min-w-0 flex-1">
          <span className="font-semibold">{approval.clientName}</span> proposed{" "}
          {change ? "these changes" : "this data source"}. Nothing is saved until you choose Apply or OK; the agent then
          hears what you changed.
        </span>
        <ApprovalWait approval={approval} prefix="Waits" testId="proposal-countdown" className="shrink-0" />
      </div>
      <div className="flex items-center gap-gap">
        <ApprovalNote approvalId={approval.id} placeholder={NOTE_EXAMPLE} onDeny={discard} inline />
        <Button data-testid="proposal-discard" onClick={discard}>
          {denyLabel("Discard", note)}
        </Button>
      </div>
    </div>
  );
}
