/**
 * Data source proposals from agents (decision 180). Main validates a proposal against its plugin's
 * manifest and holds it, secret values included, until the user saves its draft in Data Sources or
 * the MCP host releases it. The values never reach a renderer (decision 020): the draft names the
 * secret keys, and a save or test of it names the proposal, whose values main puts back here.
 */
import { normalizeFolder } from "@table-craft/desktop/datasourceTree/arrange.js";
import { DatasourceError } from "@table-craft/desktop/main/service.js";
import type {
  AgentPluginField,
  AgentPluginInfo,
  AgentProposal,
  DatasourceAnswer,
  DatasourceRequest,
  ProposalSaved,
  ProposalValue,
} from "@table-craft/desktop/mcp/messages.js";
import type {
  ConfigValue,
  ConnectionField,
  DatasourceView,
  ParsedUrl,
  PluginInfo,
  SaveDatasourceRequest,
  SecretChange,
} from "@table-craft/desktop/preload/bridge.js";
import { effectiveAccess, type McpDatasourceProposalView } from "@table-craft/desktop/settings/mcp.js";

/** How many proposals main holds at once, across agent sessions. */
export const PROPOSAL_LIMIT = 8;

type Failure = DatasourceError;

function failure(message: string, hint: string): Failure {
  return new DatasourceError(message, hint);
}

/** The datasource service's reads a proposal checks against. */
export interface ProposalSources {
  plugins(): readonly PluginInfo[];
  list(): { readonly datasources: readonly DatasourceView[] };
  /** Throws an error carrying `hint` when the plugin cannot read the URL. */
  parseUrl(pluginId: string, url: string): ParsedUrl;
}

/** The optional plugins TableCraft can download, installed or not. */
export type ProposalCatalog = () => readonly { readonly id: string; readonly name: string }[];

export interface DatasourceProposals {
  answer(request: DatasourceRequest): DatasourceAnswer;
  /** Drops the proposal and zeroes its secret values. */
  release(proposalId: string): void;
  /** Drops every proposal, as when the MCP host stops. */
  clear(): void;
  /**
   * The request with the proposal's held values in place of each `proposed` secret, and without
   * `proposal`; refuses a proposal no longer held, or a draft that is not its own.
   */
  resolve(request: SaveDatasourceRequest): SaveDatasourceRequest;
  /** What the waiting agent hears of the saved draft, and the proposal is released; null for an ordinary save. */
  saved(request: SaveDatasourceRequest, view: DatasourceView): { proposalId: string; saved: ProposalSaved } | null;
}

interface Held {
  readonly view: McpDatasourceProposalView;
  readonly secrets: Map<string, Buffer>;
  /** The draft as proposed, which the saved one is compared with. */
  readonly expected: {
    readonly name: string;
    readonly folder: string | null;
    readonly comment: string;
    readonly config: Readonly<Record<string, ConfigValue>>;
  };
}

function refused(cause: Failure): DatasourceAnswer {
  return { kind: "refused", message: cause.message, hint: cause.hint };
}

function agentField(field: ConnectionField): AgentPluginField {
  return {
    key: field.key,
    label: field.label,
    kind: field.kind,
    required: field.required === true,
    secret: field.secret === true,
    default: field.default ?? null,
    options: field.options?.map((option) => option.value) ?? null,
    hint: field.hint ?? null,
  };
}

/** The fields an agent may propose: every one but a local file path, which it may not see as the user does. */
function proposable(plugin: PluginInfo): ConnectionField[] {
  return plugin.fields.filter((field) => field.kind !== "file");
}

function opensAFile(plugin: PluginInfo): boolean {
  return plugin.fields.some((field) => field.kind === "file" && field.required === true);
}

function proposableWith(plugin: PluginInfo): boolean {
  return plugin.unavailableReason === null && !opensAFile(plugin);
}

export function pluginsForAgents(
  plugins: readonly PluginInfo[],
  catalog: readonly { readonly id: string; readonly name: string }[],
): AgentPluginInfo[] {
  const usable = plugins.filter(proposableWith);
  const installed: AgentPluginInfo[] = usable.map((plugin) => ({
    id: plugin.id,
    name: plugin.name,
    installed: true,
    urlSchemes: plugin.url?.schemes ?? [],
    fields: proposable(plugin).map(agentField),
  }));
  const missing: AgentPluginInfo[] = catalog
    .filter((entry) => !plugins.some((plugin) => plugin.id === entry.id))
    .map((entry) => ({ id: entry.id, name: entry.name, installed: false, urlSchemes: [], fields: [] }));
  return [...installed, ...missing];
}

const TRUE_TEXT = "true";
const FALSE_TEXT = "false";

/** The value in the field's kind, or a failure naming what the field takes. */
function fieldValue(plugin: PluginInfo, field: ConnectionField, value: ProposalValue): ConfigValue | Failure {
  const wrong = (takes: string): Failure =>
    failure(
      `${plugin.name}'s ${field.key} takes ${takes}.`,
      "Call list_plugins for the field's kind and options, then propose again.",
    );
  switch (field.kind) {
    case "number": {
      const number = typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
      return Number.isFinite(number) && value !== "" ? number : wrong("a number");
    }
    case "checkbox":
      if (typeof value === "boolean") return value;
      if (value === TRUE_TEXT || value === FALSE_TEXT) return value === TRUE_TEXT;
      return wrong("true or false");
    case "select": {
      const options = field.options?.map((option) => option.value) ?? [];
      return typeof value === "string" && options.includes(value) ? value : wrong(`one of ${options.join(", ")}`);
    }
    default:
      return typeof value === "boolean" ? wrong("text") : String(value);
  }
}

function isFailure(value: unknown): value is Failure {
  return value instanceof DatasourceError;
}

function same(a: ConfigValue | undefined, b: ConfigValue | undefined): boolean {
  return String(a ?? "") === String(b ?? "");
}

export function createDatasourceProposals(sources: ProposalSources, catalog: ProposalCatalog): DatasourceProposals {
  const held = new Map<string, Held>();

  function release(proposalId: string): void {
    const proposal = held.get(proposalId);
    if (proposal === undefined) return;
    held.delete(proposalId);
    for (const value of proposal.secrets.values()) value.fill(0);
  }

  function pluginFor(named: string): PluginInfo | Failure {
    const wanted = named.toLowerCase();
    const plugins = sources.plugins();
    const plugin = plugins.find((p) => p.id === named) ?? plugins.find((p) => p.name.toLowerCase() === wanted);
    if (plugin === undefined) {
      const optional = catalog().find((entry) => entry.id === named || entry.name.toLowerCase() === wanted);
      if (optional !== undefined) {
        return failure(
          `${optional.name} is not installed in TableCraft.`,
          `Ask the user to install ${optional.name} in Settings › Plugins, then propose again.`,
        );
      }
      const ids = plugins.filter(proposableWith).map((p) => p.id);
      return failure(`No plugin "${named}" is installed.`, `Use one of: ${ids.join(", ")}.`);
    }
    if (plugin.unavailableReason !== null) {
      return failure(
        `${plugin.name} is unavailable: ${plugin.unavailableReason}`,
        "Ask the user to fix the plugin in Settings › Plugins.",
      );
    }
    if (opensAFile(plugin)) {
      return failure(
        `${plugin.name} opens a file on this computer, which agents cannot propose.`,
        "Ask the user to add it in the Data Sources dialog.",
      );
    }
    return plugin;
  }

  function configOf(
    plugin: PluginInfo,
    given: Readonly<Record<string, ProposalValue | null>>,
    update: boolean,
  ): Record<string, ConfigValue | null> | Failure {
    const fields = proposable(plugin);
    const config: Record<string, ConfigValue | null> = {};
    for (const [key, value] of Object.entries(given)) {
      const field = fields.find((candidate) => candidate.key === key);
      if (field === undefined) {
        const keys = fields.filter((candidate) => candidate.secret !== true).map((candidate) => candidate.key);
        return failure(`${plugin.name} has no field "${key}".`, `Its fields are: ${keys.join(", ")}.`);
      }
      if (field.secret === true) {
        return failure(`${key} is a secret field.`, `Pass it in secrets, not config, or leave it to the user.`);
      }
      if (value === null) {
        if (!update) return failure(`${key} is null.`, "Leave a field out to take its default.");
        config[key] = null;
        continue;
      }
      const checked = fieldValue(plugin, field, value);
      if (isFailure(checked)) return checked;
      config[key] = checked;
    }
    return config;
  }

  function secretsOf(plugin: PluginInfo, given: Readonly<Record<string, string>>): Map<string, Buffer> | Failure {
    const keys = plugin.fields.filter((field) => field.secret === true).map((field) => field.key);
    const values = new Map<string, Buffer>();
    for (const [key, value] of Object.entries(given)) {
      if (!keys.includes(key)) {
        for (const buffer of values.values()) buffer.fill(0);
        return failure(
          `${key} is not a secret field of ${plugin.name}.`,
          keys.length === 0 ? `${plugin.name} takes no secrets.` : `Its secret fields are: ${keys.join(", ")}.`,
        );
      }
      if (value !== "") values.set(key, Buffer.from(value, "utf8"));
    }
    return values;
  }

  function urlParts(plugin: PluginInfo, url: string | undefined): ParsedUrl | Failure {
    if (url === undefined) return { values: {}, secrets: {}, ignored: [] };
    if (plugin.url === null) {
      return failure(`${plugin.name} reads no connection URL.`, "Pass its fields in config instead.");
    }
    try {
      return sources.parseUrl(plugin.id, url);
    } catch (cause) {
      const hint = (cause as { hint?: unknown }).hint;
      return failure(
        cause instanceof Error ? cause.message : String(cause),
        typeof hint === "string" ? hint : "Pass the fields in config instead.",
      );
    }
  }

  function defaultName(plugin: PluginInfo, config: Readonly<Record<string, ConfigValue | null>>): string {
    const hostKey = plugin.url?.parts.host;
    const host = hostKey === undefined ? undefined : config[hostKey];
    return typeof host === "string" && host !== "" ? `${plugin.name} ${host}` : plugin.name;
  }

  function propose(proposalId: string, proposal: AgentProposal): DatasourceAnswer {
    if (held.size >= PROPOSAL_LIMIT) {
      return refused(
        failure(
          "Too many proposals are waiting in TableCraft.",
          "Wait for the user to answer them, then propose again.",
        ),
      );
    }
    let target: DatasourceView | undefined;
    let plugin: PluginInfo | Failure;
    if (proposal.action === "update") {
      target = sources.list().datasources.find((datasource) => datasource.id === proposal.targetId);
      if (target === undefined || target.ephemeral || effectiveAccess(target) === "off") {
        return refused(
          failure("That data source is not exposed to agents.", "Call list_datasources for the ones that are."),
        );
      }
      plugin = pluginFor(target.pluginId);
    } else {
      plugin = pluginFor(proposal.plugin ?? "");
    }
    if (isFailure(plugin)) return refused(plugin);
    const parsed = urlParts(plugin, proposal.url);
    if (isFailure(parsed)) return refused(parsed);
    const config = configOf(plugin, { ...parsed.values, ...proposal.config }, target !== undefined);
    if (isFailure(config)) return refused(config);
    const secrets = secretsOf(plugin, { ...parsed.secrets, ...proposal.secrets });
    if (isFailure(secrets)) return refused(secrets);
    const base = target?.config ?? {};
    const expectedConfig: Record<string, ConfigValue> = { ...base };
    for (const [key, value] of Object.entries(config)) {
      if (value === null) delete expectedConfig[key];
      else expectedConfig[key] = value;
    }
    const name = proposal.name?.trim() ?? target?.name ?? defaultName(plugin, config);
    const folder = proposal.folder === undefined ? undefined : normalizeFolder(proposal.folder);
    const view: McpDatasourceProposalView = {
      id: proposalId,
      action: proposal.action,
      targetId: target?.id ?? null,
      pluginId: plugin.id,
      pluginName: plugin.name,
      name,
      ...(folder === undefined ? {} : { folder }),
      ...(proposal.comment === undefined ? {} : { comment: proposal.comment }),
      config,
      secretKeys: [...secrets.keys()],
    };
    held.set(proposalId, {
      view,
      secrets,
      expected: {
        name,
        folder: folder === undefined ? (target?.folder ?? null) : folder,
        comment: proposal.comment ?? target?.comment ?? "",
        config: expectedConfig,
      },
    });
    return { kind: "proposed", view };
  }

  function heldFor(request: SaveDatasourceRequest): Held {
    const proposalId = request.proposal;
    const proposal = proposalId === undefined ? undefined : held.get(proposalId);
    if (proposal === undefined) {
      throw failure(
        "The agent stopped waiting for this proposal, so the values it supplied are gone.",
        "Type the secret fields yourself, then save or test again.",
      );
    }
    if ((request.datasource.id ?? null) !== proposal.view.targetId) {
      throw failure("This draft is not the agent's proposal.", "Reopen the proposal from the agent chip.");
    }
    return proposal;
  }

  return {
    answer(request) {
      if (request.kind === "plugins") {
        return { kind: "plugins", plugins: pluginsForAgents(sources.plugins(), catalog()) };
      }
      return propose(request.proposalId, request.proposal);
    },
    release,
    clear() {
      for (const proposalId of [...held.keys()]) release(proposalId);
    },
    resolve(request) {
      const { proposal: _proposal, ...rest } = request;
      const proposed = Object.values(request.secrets).some((change) => change.action === "proposed");
      if (request.proposal === undefined && !proposed) return rest;
      const proposal = heldFor(request);
      const secrets: Record<string, SecretChange> = {};
      for (const [key, change] of Object.entries(request.secrets)) {
        if (change.action !== "proposed") {
          secrets[key] = change;
          continue;
        }
        const value = proposal.secrets.get(key);
        if (value === undefined) {
          throw failure(`The agent supplied no ${key}.`, `Type ${key} yourself, then save or test again.`);
        }
        secrets[key] = { action: "set", value: value.toString("utf8") };
      }
      return { ...rest, secrets };
    },
    saved(request, saved) {
      const proposalId = request.proposal;
      const proposal = proposalId === undefined ? undefined : held.get(proposalId);
      if (proposalId === undefined || proposal === undefined) return null;
      const { expected } = proposal;
      const plugin = sources.plugins().find((candidate) => candidate.id === saved.pluginId);
      const changed: string[] = [];
      if (saved.name !== expected.name) changed.push("name");
      if (saved.folder !== expected.folder) changed.push("folder");
      if (saved.comment !== expected.comment) changed.push("comment");
      for (const field of plugin?.fields ?? []) {
        if (field.secret === true) {
          const supplied = proposal.secrets.has(field.key);
          const action = request.secrets[field.key]?.action ?? "keep";
          if (supplied ? action !== "proposed" : action === "set") changed.push(field.key);
          continue;
        }
        const fallback = field.default;
        if (!same(saved.config[field.key] ?? fallback, expected.config[field.key] ?? fallback)) changed.push(field.key);
      }
      release(proposalId);
      return {
        proposalId,
        saved: {
          datasource: { id: saved.id, name: saved.name, plugin: saved.pluginId, access: effectiveAccess(saved) },
          userChanged: changed,
        },
      };
    },
  };
}
