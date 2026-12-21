import { refusalText, type ApprovalOutcome, type ApprovalSettlement } from "@table-craft/desktop/mcp/approvals.js";
import type {
  AgentPluginField,
  AgentPluginInfo,
  AgentProposal,
  DatasourceAnswer,
  ProposalSaved,
} from "@table-craft/desktop/mcp/messages.js";
import {
  exposedDatasource,
  textResult,
  ToolFailure,
  type Caller,
  type ToolContext,
  type ToolResult,
} from "@table-craft/desktop/mcp/toolKit.js";
import { AGENT_ACCESS_LABELS, type McpDatasourceProposalView } from "@table-craft/desktop/settings/mcp.js";

/** How long a proposal waits for the user: typing a password and testing takes longer than a statement's minute. */
export const PROPOSAL_TIMEOUT_MS = 300_000;
const PROPOSAL_ID_PREFIX = "p";

export const PROPOSAL_REFUSALS: Readonly<Record<Exclude<ApprovalOutcome, "allowed">, string>> = {
  denied: "The user discarded the proposed data source.",
  handedOff: "The user discarded the proposed data source.",
  timedOut:
    "Nobody saved the proposed data source in TableCraft in time. The user still has the draft and may save it later; call list_datasources to check.",
  noWindow: "TableCraft has no window open to show the proposal, so nothing was proposed.",
  paused: "Agents are paused in TableCraft.",
};

const ALREADY_WAITING =
  "Wait for the user to answer the proposal you already sent before proposing another data source.";

export type ProposalArguments = Omit<AgentProposal, "action" | "targetId" | "plugin"> & {
  readonly reason: string;
};

function fieldText(field: AgentPluginField): string {
  const facts = [
    field.kind,
    ...(field.required ? ["required"] : []),
    ...(field.secret ? ["secret"] : []),
    ...(field.default === null ? [] : [`default ${String(field.default)}`]),
    ...(field.options === null ? [] : [`one of ${field.options.join(", ")}`]),
  ];
  return `  - ${field.key}: ${field.label} (${facts.join(", ")})`;
}

function pluginText(plugin: AgentPluginInfo): string {
  if (!plugin.installed)
    return `- ${plugin.id}: ${plugin.name}, not installed; the user installs it in Settings › Plugins`;
  const url = plugin.urlSchemes.length === 0 ? "" : `, reads ${plugin.urlSchemes.map((s) => `${s}://`).join(" ")} URLs`;
  return [`- ${plugin.id}: ${plugin.name}${url}`, ...plugin.fields.map(fieldText)].join("\n");
}

export async function listPlugins(context: ToolContext): Promise<ToolResult> {
  const answer = await context.proposals.ask({ kind: "plugins" });
  if (answer.kind !== "plugins") throw new ToolFailure("TableCraft could not list its plugins.");
  return textResult(answer.plugins.map(pluginText).join("\n"), { plugins: answer.plugins });
}

function savedText(saved: ProposalSaved, action: AgentProposal["action"]): string {
  const { datasource } = saved;
  const verb = action === "create" ? "saved the new data source" : "saved the changes to";
  const changed =
    saved.userChanged.length === 0 ? "" : ` Before saving, the user changed: ${saved.userChanged.join(", ")}.`;
  return `The user ${verb} ${datasource.name} (id ${datasource.id}, ${datasource.plugin}); agents have ${AGENT_ACCESS_LABELS[datasource.access]} access.${changed}`;
}

export interface DatasourceTools {
  createDatasource(caller: Caller, plugin: string, args: ProposalArguments): Promise<ToolResult>;
  updateDatasource(caller: Caller, datasource: string, args: ProposalArguments): Promise<ToolResult>;
}

/**
 * `create_datasource` and `update_datasource` (decision 180): main validates and holds the
 * proposal, and only the user's Save in Data Sources allows its approval. No grant, setting or
 * access level skips the wait.
 */
export function createDatasourceTools(context: ToolContext): DatasourceTools {
  const waitingSessions = new Set<string>();
  let next = 0;

  function refusal(answer: DatasourceAnswer): ToolFailure {
    if (answer.kind === "refused") return new ToolFailure(`${answer.message} ${answer.hint}`, "refused");
    return new ToolFailure("TableCraft could not read the proposal.");
  }

  async function propose(caller: Caller, proposal: AgentProposal, reason: string): Promise<ToolResult> {
    if (waitingSessions.has(caller.sessionId)) throw new ToolFailure(ALREADY_WAITING, "refused");
    waitingSessions.add(caller.sessionId);
    next += 1;
    const proposalId = `${PROPOSAL_ID_PREFIX}${String(next)}`;
    try {
      const answer = await context.proposals.ask({ kind: "propose", proposalId, proposal });
      if (answer.kind !== "proposed") throw refusal(answer);
      return await wait(caller, answer.view, reason, proposal.action);
    } finally {
      waitingSessions.delete(caller.sessionId);
      context.proposals.release(proposalId);
    }
  }

  async function wait(
    caller: Caller,
    view: McpDatasourceProposalView,
    reason: string,
    action: AgentProposal["action"],
  ): Promise<ToolResult> {
    const asked = context.now();
    let settlement: ApprovalSettlement;
    try {
      settlement = await context.approvals.request({
        sessionId: caller.sessionId,
        clientName: caller.clientName,
        datasourceId: view.targetId ?? view.id,
        datasourceName: view.name,
        sql: "",
        kind: "other",
        subject: "datasource",
        database: null,
        destructive: null,
        reason,
        allowable: false,
        proposal: view,
        timeoutMs: PROPOSAL_TIMEOUT_MS,
      });
    } finally {
      caller.waits.add(context.now() - asked);
    }
    const { outcome, note } = settlement;
    const saved = context.proposals.takeSaved(view.id);
    if (outcome !== "allowed" || saved === undefined) {
      throw new ToolFailure(
        refusalText(PROPOSAL_REFUSALS[outcome === "allowed" ? "denied" : outcome], note),
        "denied",
        note,
      );
    }
    return textResult(savedText(saved, action), { ...saved });
  }

  return {
    createDatasource: (caller, plugin, { reason, ...fields }) =>
      propose(caller, { action: "create", targetId: null, plugin, ...fields }, reason),
    updateDatasource(caller, named, { reason, ...fields }) {
      const target = exposedDatasource(context, named);
      if (Object.values(fields).every((value) => value === undefined)) {
        throw new ToolFailure("Propose at least one change: name, url, config, secrets, folder or comment.", "refused");
      }
      return propose(caller, { action: "update", targetId: target.id, plugin: null, ...fields }, reason);
    },
  };
}
