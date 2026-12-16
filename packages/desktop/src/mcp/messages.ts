import type { ServerSeen } from "@table-craft/desktop/engine/protocol.js";
import type { LogRecord } from "@table-craft/desktop/log/record.js";
import type {
  AgentAccess,
  McpDatasourceProposalView,
  McpKnownClient,
  McpStatus,
  McpUiAnswer,
  McpUiDelivery,
  McpUiTarget,
  McpUserControl,
} from "@table-craft/desktop/settings/mcp.js";

/** Main → MCP host, first: what to serve and with which token. */
export const MCP_BOOT_MESSAGE = "mcp.boot";
/** Main → MCP host: the datasources and their effective access, after any change. */
export const MCP_DATASOURCES_MESSAGE = "mcp.datasources";
/** Main → MCP host: a setting the host reads changed. */
export const MCP_CONFIG_MESSAGE = "mcp.config";
/** MCP host → main: open an engine port for a datasource. */
export const MCP_ENGINE_REQUEST_MESSAGE = "mcp.engineRequest";
/** Main → MCP host: the port, transferred with this message. */
export const MCP_ENGINE_PORT_MESSAGE = "mcp.enginePort";
/** Main → MCP host: how the request ended; a connected one's port arrived just before. */
export const MCP_ENGINE_ANSWER_MESSAGE = "mcp.engineAnswer";
/** MCP host → main: the status windows draw. */
export const MCP_STATUS_MESSAGE = "mcp.status";
/** Main → MCP host: the user's control: an approval answer, pause, a disconnect, whether a window is open. */
export const MCP_CONTROL_MESSAGE = "mcp.control";
/** MCP host → main: one agent statement for the query history. */
export const MCP_HISTORY_MESSAGE = "mcp.history";
/** MCP host → main: a request for a window, the only agent traffic main relays (decision 161). */
export const MCP_UI_REQUEST_MESSAGE = "mcp.uiRequest";
/** Main → MCP host: the window's answer, stamped with the window it came from; null when it is gone. */
export const MCP_UI_ANSWER_MESSAGE = "mcp.uiAnswer";
/** MCP host → main: what a server said of itself when an agent session opened (decision 131). */
export const MCP_SERVER_SEEN_MESSAGE = "mcp.server-seen";
/** MCP host → main: the plugins agents may propose, or a data source proposal to hold (decision 180). */
export const MCP_DATASOURCE_REQUEST_MESSAGE = "mcp.datasourceRequest";
/** Main → MCP host: the answer to a `mcp.datasourceRequest`. */
export const MCP_DATASOURCE_ANSWER_MESSAGE = "mcp.datasourceAnswer";
/** MCP host → main: a proposal stopped waiting; main drops it and its secret values. */
export const MCP_DATASOURCE_RELEASE_MESSAGE = "mcp.datasourceRelease";
export const MCP_LOG_MESSAGE = "mcp.log";
export const MCP_SHUTDOWN_MESSAGE = "mcp.shutdown";

/** A datasource as the MCP host sees it: no config, no secrets (decision 020). */
export interface AgentDatasource {
  readonly id: string;
  readonly name: string;
  readonly pluginId: string;
  readonly comment: string | null;
  /** Already capped by the datasource's read-only flag. */
  readonly access: AgentAccess;
  /**
   * The top-level namespaces the catalog tools show: the datasource's agent schemas, else what
   * Manage Shown Schemas keeps (decision 117); absent when every one is shown.
   */
  readonly schemas?: readonly string[];
  /** This datasource's row limit; absent, `McpConfig.rowCap`. */
  readonly rowCap?: number;
  /** This datasource's statement timeout in seconds; absent, `McpConfig.timeoutSeconds`. */
  readonly timeoutSeconds?: number;
}

export interface McpConfig {
  readonly rowCap: number;
  readonly timeoutSeconds: number;
  readonly clients: readonly McpKnownClient[];
  /** Whether an agent's `focus: true` may bring the window forward (`settings.mcp.allowFocus`). */
  readonly allowFocus: boolean;
}

export interface McpBoot extends McpConfig {
  readonly kind: typeof MCP_BOOT_MESSAGE;
  readonly port: number;
  readonly token: string;
  readonly serverVersion: string;
  readonly datasources: readonly AgentDatasource[];
  readonly windows: boolean;
}

export type ProposalValue = string | number | boolean;

/** A data source as an agent proposed it, validated by main against the plugin's manifest. */
export interface AgentProposal {
  readonly action: "create" | "update";
  /** For an update, the exposed data source it changes. */
  readonly targetId: string | null;
  /** The plugin id or name; for an update, null. */
  readonly plugin: string | null;
  readonly name?: string | undefined;
  readonly url?: string | undefined;
  /** Null resets a field to its default, for an update. */
  readonly config?: Readonly<Record<string, ProposalValue | null>> | undefined;
  readonly secrets?: Readonly<Record<string, string>> | undefined;
  readonly folder?: string | undefined;
  readonly comment?: string | undefined;
}

/** A connection field as `list_plugins` shows it. */
export interface AgentPluginField {
  readonly key: string;
  readonly label: string;
  readonly kind: string;
  readonly required: boolean;
  readonly secret: boolean;
  readonly default: ProposalValue | null;
  readonly options: readonly string[] | null;
  readonly hint: string | null;
}

export interface AgentPluginInfo {
  readonly id: string;
  readonly name: string;
  /** False for an optional plugin the user has not installed; it lists no fields. */
  readonly installed: boolean;
  /** The URL schemes the plugin reads; empty when it reads no connection URL. */
  readonly urlSchemes: readonly string[];
  readonly fields: readonly AgentPluginField[];
}

export type DatasourceRequest =
  | { readonly kind: "plugins" }
  | { readonly kind: "propose"; readonly proposalId: string; readonly proposal: AgentProposal };

export type DatasourceAnswer =
  | { readonly kind: "plugins"; readonly plugins: readonly AgentPluginInfo[] }
  | { readonly kind: "proposed"; readonly view: McpDatasourceProposalView }
  | { readonly kind: "refused"; readonly message: string; readonly hint: string };

/** What the agent hears once the user saved its proposal. */
export interface ProposalSaved {
  readonly datasource: {
    readonly id: string;
    readonly name: string;
    readonly plugin: string;
    readonly access: AgentAccess;
  };
  /** The fields the user changed from the proposal, by key; never their values. */
  readonly userChanged: readonly string[];
}

export type McpControl =
  | McpUserControl
  | { readonly action: "windows"; readonly open: boolean }
  /** Main only, after `service.save` stored a proposal's draft: the one way such an approval is allowed. */
  | { readonly action: "proposalSaved"; readonly proposalId: string; readonly saved: ProposalSaved };

/** One agent statement as the history keeps it; main adds `source: "agent"`. */
export interface AgentHistoryEntry {
  readonly datasourceId: string;
  readonly sql: string;
  readonly startedAt: number;
  readonly durationMs: number;
  readonly outcome: "success" | "error" | "cancelled";
  readonly rowCount: number | null;
  readonly message: string | null;
  /** The name the agent's client gave at `initialize`. */
  readonly client: string;
}

export type EngineAnswer =
  | { readonly status: "connected" }
  | { readonly status: "failed"; readonly message: string; readonly hint: string | null };

export type MainToMcp =
  | McpBoot
  | { readonly kind: typeof MCP_DATASOURCES_MESSAGE; readonly datasources: readonly AgentDatasource[] }
  | ({ readonly kind: typeof MCP_CONFIG_MESSAGE } & McpConfig)
  | { readonly kind: typeof MCP_ENGINE_PORT_MESSAGE; readonly requestId: number }
  | { readonly kind: typeof MCP_ENGINE_ANSWER_MESSAGE; readonly requestId: number; readonly answer: EngineAnswer }
  | ({ readonly kind: typeof MCP_CONTROL_MESSAGE } & McpControl)
  | {
      readonly kind: typeof MCP_UI_ANSWER_MESSAGE;
      readonly requestId: number;
      readonly window: number | null;
      readonly answer: McpUiAnswer | null;
    }
  | {
      readonly kind: typeof MCP_DATASOURCE_ANSWER_MESSAGE;
      readonly requestId: number;
      readonly answer: DatasourceAnswer;
    }
  | { readonly kind: typeof MCP_SHUTDOWN_MESSAGE };

export type McpToMain =
  | { readonly kind: typeof MCP_ENGINE_REQUEST_MESSAGE; readonly requestId: number; readonly datasourceId: string }
  | { readonly kind: typeof MCP_STATUS_MESSAGE; readonly status: McpStatus }
  | { readonly kind: typeof MCP_HISTORY_MESSAGE; readonly entry: AgentHistoryEntry }
  | ({ readonly kind: typeof MCP_SERVER_SEEN_MESSAGE; readonly datasourceId: string } & ServerSeen)
  | ({ readonly kind: typeof MCP_UI_REQUEST_MESSAGE; readonly target: McpUiTarget } & McpUiDelivery)
  | {
      readonly kind: typeof MCP_DATASOURCE_REQUEST_MESSAGE;
      readonly requestId: number;
      readonly request: DatasourceRequest;
    }
  | { readonly kind: typeof MCP_DATASOURCE_RELEASE_MESSAGE; readonly proposalId: string }
  | { readonly kind: typeof MCP_LOG_MESSAGE; readonly record: LogRecord };
