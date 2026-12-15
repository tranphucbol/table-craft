import { describe, expect, it } from "vitest";
import {
  createDatasourceProposals,
  PROPOSAL_LIMIT,
  type ProposalSources,
} from "@table-craft/desktop/main/datasourceProposals.js";
import type { AgentProposal, DatasourceAnswer } from "@table-craft/desktop/mcp/messages.js";
import type {
  DatasourceView,
  ParsedUrl,
  PluginInfo,
  SaveDatasourceRequest,
} from "@table-craft/desktop/preload/bridge.js";
import type { McpDatasourceProposalView } from "@table-craft/desktop/settings/mcp.js";
import { POSTGRES_PLUGIN, REDIS_PLUGIN, SQLITE_PLUGIN, view } from "../renderer/datasourceViews.js";

const BROKEN_PLUGIN: PluginInfo = {
  ...REDIS_PLUGIN,
  id: "broken",
  name: "Broken",
  unavailableReason: "It needs API 9.",
};
const CATALOG = [
  { id: "postgres", name: "PostgreSQL" },
  { id: "oracle", name: "Oracle" },
];
const SHOP = view({ id: "shop", name: "Shop", config: { host: "db", port: 5432, user: "app" }, agentAccess: "ask" });
const HIDDEN = view({ id: "hidden", name: "Hidden", config: { host: "db" } });

function sources(datasources: readonly DatasourceView[] = [SHOP, HIDDEN]): ProposalSources {
  return {
    plugins: () => [POSTGRES_PLUGIN, REDIS_PLUGIN, SQLITE_PLUGIN, BROKEN_PLUGIN],
    list: () => ({ datasources }),
    parseUrl(_pluginId, url): ParsedUrl {
      if (!url.startsWith("postgres://")) throw Object.assign(new Error("Not a PostgreSQL URL."), { hint: "Fix it." });
      return {
        values: { host: "db.internal", port: 6432, user: "agent" },
        secrets: { password: "s3cret" },
        ignored: [],
      };
    },
  };
}

function create(overrides: Partial<AgentProposal> = {}): AgentProposal {
  return { action: "create", targetId: null, plugin: "postgres", ...overrides };
}

function proposed(answer: DatasourceAnswer): McpDatasourceProposalView {
  if (answer.kind !== "proposed") throw new Error(`Expected a proposal, got ${JSON.stringify(answer)}`);
  return answer.view;
}

function refusal(answer: DatasourceAnswer): string {
  if (answer.kind !== "refused") throw new Error(`Expected a refusal, got ${JSON.stringify(answer)}`);
  return `${answer.message} ${answer.hint}`;
}

function saveRequest(overrides: Partial<SaveDatasourceRequest> = {}): SaveDatasourceRequest {
  return {
    datasource: {
      id: null,
      name: "PostgreSQL db.internal",
      pluginId: "postgres",
      folder: null,
      color: null,
      readOnly: false,
      comment: "",
      config: { host: "db.internal", port: 6432, user: "agent" },
      secretModes: { password: "forever" },
    },
    secrets: { password: { action: "proposed" } },
    proposal: "p1",
    ...overrides,
  } as SaveDatasourceRequest;
}

describe("data source proposals", () => {
  it("givenInstalledAndCatalogPlugins_whenListed_thenUsableOnesWithFieldsAndMissingOnesToInstall", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);

    const answer = proposals.answer({ kind: "plugins" });

    if (answer.kind !== "plugins") throw new Error("Expected plugins");
    expect(answer.plugins.map((plugin) => [plugin.id, plugin.installed])).toEqual([
      ["postgres", true],
      ["redis", true],
      ["oracle", false],
    ]);
    const postgres = answer.plugins[0];
    expect(postgres?.urlSchemes).toEqual(["postgresql", "postgres"]);
    expect(postgres?.fields.map((field) => field.key)).not.toContain("sslRootCert");
    expect(postgres?.fields.find((field) => field.key === "sslMode")).toMatchObject({
      kind: "select",
      default: "disable",
      options: ["disable", "require", "verify-ca", "verify-full"],
    });
    expect(postgres?.fields.find((field) => field.key === "password")).toMatchObject({ secret: true });
  });

  it("givenUrlAndConfig_whenProposed_thenConfigWinsAndSecretsAreNamedOnly", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);

    const answer = proposals.answer({
      kind: "propose",
      proposalId: "p1",
      proposal: create({
        url: "postgres://agent:s3cret@db.internal:6432/shop",
        config: { port: "7000", sslMode: "require" },
      }),
    });

    const shown = proposed(answer);
    expect(shown).toMatchObject({
      id: "p1",
      action: "create",
      targetId: null,
      pluginId: "postgres",
      pluginName: "PostgreSQL",
      name: "PostgreSQL db.internal",
      config: { host: "db.internal", port: 7000, user: "agent", sslMode: "require" },
      secretKeys: ["password"],
    });
    expect(JSON.stringify(answer)).not.toContain("s3cret");
  });

  it("givenPluginByName_whenProposed_thenFound", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);

    const shown = proposed(
      proposals.answer({
        kind: "propose",
        proposalId: "p1",
        proposal: create({ plugin: "redis", name: " Cache ", folder: "/Docker//Local/" }),
      }),
    );

    expect(shown).toMatchObject({ pluginId: "redis", name: "Cache", folder: "Docker/Local" });
  });

  it("givenBadProposals_whenProposed_thenRefusedSayingWhatToDo", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);
    const ask = (proposal: AgentProposal): string =>
      refusal(proposals.answer({ kind: "propose", proposalId: "p", proposal }));

    expect(ask(create({ plugin: "oracle" }))).toBe(
      "Oracle is not installed in TableCraft. Ask the user to install Oracle in Settings › Plugins, then propose again.",
    );
    expect(ask(create({ plugin: "mongo" }))).toBe('No plugin "mongo" is installed. Use one of: postgres, redis.');
    expect(ask(create({ plugin: "broken" }))).toContain("Broken is unavailable: It needs API 9.");
    expect(ask(create({ plugin: "sqlite", url: "sqlite:///tmp/app.db" }))).toBe(
      "SQLite opens a file on this computer, which agents cannot propose. Ask the user to add it in the Data Sources dialog.",
    );
    expect(ask(create({ config: { colour: "red" } }))).toContain(
      'PostgreSQL has no field "colour". Its fields are: host, port,',
    );
    expect(ask(create({ config: { sslRootCert: "/etc/ca.pem" } }))).toContain('has no field "sslRootCert"');
    expect(ask(create({ config: { password: "x" } }))).toContain("password is a secret field.");
    expect(ask(create({ config: { port: "many" } }))).toContain("PostgreSQL's port takes a number.");
    expect(ask(create({ config: { sslMode: "maybe" } }))).toContain(
      "takes one of disable, require, verify-ca, verify-full",
    );
    expect(ask(create({ config: { host: true } }))).toContain("takes text");
    expect(ask(create({ config: { host: null } }))).toContain("host is null.");
    expect(ask(create({ secrets: { user: "x" } }))).toContain("Its secret fields are: password, sslKeyPassphrase.");
    expect(ask(create({ plugin: "redis", secrets: { password: "x" } }))).toContain("Redis takes no secrets.");
    expect(ask(create({ plugin: "redis", url: "redis://x" }))).toContain("Redis reads no connection URL.");
    expect(ask(create({ url: "mysql://x" }))).toBe("Not a PostgreSQL URL. Fix it.");
    expect(ask({ action: "update", targetId: "hidden", plugin: null, name: "x" })).toContain(
      "That data source is not exposed to agents.",
    );
  });

  it("givenLimitReached_whenProposed_thenRefusedUntilOneIsReleased", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);
    for (let index = 0; index < PROPOSAL_LIMIT; index += 1)
      proposed(proposals.answer({ kind: "propose", proposalId: `p${String(index)}`, proposal: create() }));

    expect(refusal(proposals.answer({ kind: "propose", proposalId: "pX", proposal: create() }))).toContain(
      "Too many proposals are waiting",
    );
    proposals.release("p0");
    proposed(proposals.answer({ kind: "propose", proposalId: "pX", proposal: create() }));
  });

  it("givenProposal_whenDraftSaved_thenHeldSecretPutBackAndProposalDropped", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);
    proposals.answer({
      kind: "propose",
      proposalId: "p1",
      proposal: create({ url: "postgres://agent:s3cret@db.internal:6432/shop" }),
    });

    const resolved = proposals.resolve(saveRequest());

    expect(resolved.secrets).toEqual({ password: { action: "set", value: "s3cret" } });
    expect(resolved).not.toHaveProperty("proposal");
    expect(proposals.resolve(saveRequest()).secrets).toEqual({ password: { action: "set", value: "s3cret" } });
  });

  it("givenReleasedOrForeignProposal_whenResolved_thenRefused", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);
    proposals.answer({ kind: "propose", proposalId: "p1", proposal: create() });

    expect(() => proposals.resolve(saveRequest())).toThrow("The agent supplied no password.");
    expect(() => proposals.resolve(saveRequest({ datasource: { ...saveRequest().datasource, id: "shop" } }))).toThrow(
      "This draft is not the agent's proposal.",
    );
    proposals.release("p1");
    expect(() => proposals.resolve(saveRequest())).toThrow("The agent stopped waiting for this proposal");
    expect(() => proposals.resolve(saveRequest({ proposal: undefined }))).toThrow("The agent stopped waiting");
    const ordinary = saveRequest({ proposal: undefined, secrets: { password: { action: "set", value: "x" } } });
    expect(proposals.resolve(ordinary).secrets).toEqual(ordinary.secrets);
  });

  it("givenUserEdits_whenSaved_thenAgentHearsWhatChangedAndProposalIsReleased", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);
    proposals.answer({
      kind: "propose",
      proposalId: "p1",
      proposal: create({ url: "postgres://agent:s3cret@db.internal:6432/shop" }),
    });
    const request = saveRequest({
      secrets: { password: { action: "set", value: "typed" }, sslKeyPassphrase: { action: "keep" } },
    });
    const saved = view({
      id: "ds-9",
      name: "Reporting",
      config: { host: "db.internal", port: 6432, user: "agent", sslMode: "disable" },
      agentAccess: "askReads",
    });

    const heard = proposals.saved(request, saved);

    expect(heard).toEqual({
      proposalId: "p1",
      saved: {
        datasource: { id: "ds-9", name: "Reporting", plugin: "postgres", access: "askReads" },
        userChanged: ["name", "password"],
      },
    });
    expect(proposals.saved(request, saved)).toBeNull();
    expect(() => proposals.resolve(saveRequest())).toThrow("The agent stopped waiting");
  });

  it("givenUpdate_whenSavedAsProposed_thenNothingChangedAndNullResetsToDefault", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);
    const shown = proposed(
      proposals.answer({
        kind: "propose",
        proposalId: "p1",
        proposal: { action: "update", targetId: "shop", plugin: null, config: { port: null, database: "orders" } },
      }),
    );
    expect(shown).toMatchObject({ targetId: "shop", name: "Shop", config: { port: null, database: "orders" } });

    const heard = proposals.saved(
      saveRequest({ datasource: { ...saveRequest().datasource, id: "shop" }, secrets: {} }),
      { ...SHOP, config: { host: "db", user: "app", database: "orders" } },
    );

    expect(heard?.saved.userChanged).toEqual([]);
    expect(heard?.saved.datasource.access).toBe("ask");
  });

  it("givenHeldSecrets_whenCleared_thenBuffersZeroedAndGone", () => {
    const proposals = createDatasourceProposals(sources(), () => CATALOG);
    proposals.answer({ kind: "propose", proposalId: "p1", proposal: create({ secrets: { password: "s3cret" } }) });

    proposals.clear();

    expect(() => proposals.resolve(saveRequest())).toThrow("The agent stopped waiting");
  });
});
