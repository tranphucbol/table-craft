import { describe, expect, it } from "vitest";
import { createDatasourceProposals } from "@table-craft/desktop/main/datasourceProposals.js";
import { PROPOSAL_REFUSALS, PROPOSAL_TIMEOUT_MS } from "@table-craft/desktop/mcp/datasourceTools.js";
import type { AgentDatasource, ProposalSaved } from "@table-craft/desktop/mcp/messages.js";
import type { ProposalBridge } from "@table-craft/desktop/mcp/toolKit.js";
import type { DatasourceView, SaveDatasourceRequest, SecretChange } from "@table-craft/desktop/preload/bridge.js";
import { POSTGRES_PLUGIN, view } from "../renderer/datasourceViews.js";
import { agentCaller, agentHarness, textOf, waitingApproval } from "../support/mcpHarness.js";

const SHOP: AgentDatasource = { id: "shop", name: "Shop", pluginId: "postgres", comment: null, access: "ask" };
const SHOP_VIEW = view({ id: "shop", name: "Shop", config: { host: "db", user: "app" }, agentAccess: "ask" });
const CREATE = {
  plugin: "postgres",
  url: "postgres://agent@db.internal:5432/shop",
  secrets: { password: "s3cret" },
  reason: "You asked me to connect to the reporting replica.",
};

/** Main's proposals behind the host's bridge, as `main/mcp.ts` and `mcp/host.ts` wire them. */
function mainSide() {
  const main = createDatasourceProposals(
    {
      plugins: () => [POSTGRES_PLUGIN],
      list: () => ({ datasources: [SHOP_VIEW] }),
      parseUrl: () => ({
        values: { host: "db.internal", port: 5432, user: "agent", database: "shop" },
        secrets: {},
        ignored: [],
      }),
    },
    () => [],
  );
  const saved = new Map<string, ProposalSaved>();
  const released: string[] = [];
  const bridge: ProposalBridge = {
    ask: (request) => Promise.resolve(main.answer(request)),
    release(proposalId) {
      released.push(proposalId);
      saved.delete(proposalId);
      main.release(proposalId);
    },
    takeSaved: (proposalId) => saved.get(proposalId),
  };
  return { main, saved, released, bridge };
}

function harness() {
  const side = mainSide();
  const agent = agentHarness([SHOP], { proposals: side.bridge });
  /** What the Data Sources dialog's Save does: main resolves and saves, then settles the approval. */
  function userSaves(request: SaveDatasourceRequest, stored: DatasourceView): SaveDatasourceRequest {
    const resolved = side.main.resolve(request);
    const answer = side.main.saved(request, stored);
    if (answer !== null) {
      side.saved.set(answer.proposalId, answer.saved);
      agent.approvals.settleProposal(answer.proposalId);
    }
    return resolved;
  }
  return { ...side, ...agent, userSaves };
}

function draftOf(id: string | null, config: DatasourceView["config"], secrets: Record<string, SecretChange>) {
  return {
    datasource: {
      id,
      name: "PostgreSQL db.internal",
      pluginId: "postgres",
      folder: null,
      color: null,
      readOnly: false,
      comment: "",
      config,
      secretModes: {},
    },
    secrets,
    proposal: "p1",
  } as SaveDatasourceRequest;
}

describe("MCP data source tools", () => {
  it("givenPlugins_whenListPlugins_thenFieldsAndUrlSchemesAreListed", async () => {
    const h = harness();

    const result = await h.call("list_plugins", {});

    expect(textOf(result)).toContain("- postgres: PostgreSQL, reads postgresql:// postgres:// URLs");
    expect(textOf(result)).toContain("  - password: Password (password, secret)");
    expect(textOf(result)).toContain("  - sslMode: SSL mode (select, default disable, one of disable, require");
    expect(textOf(result)).not.toContain("sslRootCert");
  });

  it("givenCreate_whenUserSavesWithEdits_thenAgentHearsTheSavedSourceAndWhatChanged", async () => {
    const h = harness();

    const outcome = h.call("create_datasource", CREATE);
    const approvalId = await waitingApproval(h.approvals);
    const [pending] = h.approvals.pending();
    expect(pending).toMatchObject({
      id: approvalId,
      subject: "datasource",
      allowable: false,
      datasourceName: "PostgreSQL db.internal",
      proposal: { id: "p1", action: "create", pluginId: "postgres", secretKeys: ["password"] },
    });
    expect(pending?.deadline).toBeGreaterThanOrEqual(PROPOSAL_TIMEOUT_MS);
    expect(JSON.stringify(pending)).not.toContain("s3cret");
    expect(h.approvals.answer(approvalId, "allowOnce")).toBe(false);

    const config = { host: "db.internal", port: 5432, user: "agent", database: "reports" };
    const resolved = h.userSaves(
      draftOf(null, config, { password: { action: "proposed" } }),
      view({ id: "ds-7", name: "PostgreSQL db.internal", config, agentAccess: "askReads" }),
    );
    const result = await outcome;

    expect(resolved.secrets).toEqual({ password: { action: "set", value: "s3cret" } });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(
      "The user saved the new data source PostgreSQL db.internal (id ds-7, postgres); agents have Ask before reads access. Before saving, the user changed: database.",
    );
    expect(result.structuredContent).toEqual({
      datasource: { id: "ds-7", name: "PostgreSQL db.internal", plugin: "postgres", access: "askReads" },
      userChanged: ["database"],
    });
    expect(h.released).toEqual(["p1"]);
  });

  it("givenProposalWaiting_whenSameSessionProposesAgain_thenRefusedButAnotherSessionMayPropose", async () => {
    const h = harness();

    const first = h.call("create_datasource", CREATE);
    const approvalId = await waitingApproval(h.approvals);
    const again = await h.call("create_datasource", CREATE);
    const other = h.call("create_datasource", CREATE, agentCaller("mcp-2"));
    await new Promise((resolve) => setImmediate(resolve));

    expect(again.isError).toBe(true);
    expect(textOf(again)).toContain("Wait for the user to answer the proposal you already sent");
    expect(h.approvals.pending()).toHaveLength(2);
    h.approvals.answer(approvalId, "deny");
    h.approvals.answer(h.approvals.pending()[0]?.id ?? "", "deny");
    expect(textOf(await first)).toContain(PROPOSAL_REFUSALS.denied);
    expect(textOf(await other)).toContain(PROPOSAL_REFUSALS.denied);
    expect(h.released).toEqual(["p1", "p2"]);
  });

  it("givenDeny_whenUserDiscards_thenAgentHearsItAndValuesAreDropped", async () => {
    const h = harness();

    const outcome = h.call("create_datasource", CREATE);
    h.approvals.answer(await waitingApproval(h.approvals), "deny");
    const result = await outcome;

    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("The user discarded the proposed data source.");
    expect(() => h.main.resolve(draftOf(null, {}, { password: { action: "proposed" } }))).toThrow(
      "The agent stopped waiting",
    );
  });

  it("givenDenyWithNote_whenUserDiscards_thenAgentReadsTheNote", async () => {
    const h = harness();

    const outcome = h.call("create_datasource", CREATE);
    h.approvals.answer(await waitingApproval(h.approvals), "deny", "Use the existing reporting connection");

    expect(textOf(await outcome)).toBe(
      'The user discarded the proposed data source.\nThe user said: "Use the existing reporting connection"',
    );
  });

  it("givenInvalidProposal_whenCreate_thenRefusedWithoutAsking", async () => {
    const h = harness();

    const result = await h.call("create_datasource", { ...CREATE, config: { port: "many" } });

    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("PostgreSQL's port takes a number.");
    expect(h.approvals.pending()).toEqual([]);
  });

  it("givenUpdate_whenNothingProposedOrSourceHidden_thenRefused", async () => {
    const h = harness();

    const empty = await h.call("update_datasource", { datasource: "Shop", reason: "fix it" });
    const hidden = await h.call("update_datasource", { datasource: "crm", name: "CRM", reason: "fix it" });

    expect(textOf(empty)).toContain("Propose at least one change");
    expect(hidden.isError).toBe(true);
    expect(h.approvals.pending()).toEqual([]);
  });

  it("givenUpdate_whenSavedAsProposed_thenAgentHearsNoChanges", async () => {
    const h = harness();

    const outcome = h.call("update_datasource", { datasource: "Shop", config: { database: "orders" }, reason: "x" });
    await waitingApproval(h.approvals);
    expect(h.approvals.pending()[0]).toMatchObject({
      datasourceId: "shop",
      proposal: { action: "update", targetId: "shop" },
    });
    const config = { host: "db", user: "app", database: "orders" };
    h.userSaves(
      { ...draftOf("shop", config, {}), datasource: { ...draftOf("shop", config, {}).datasource, name: "Shop" } },
      { ...SHOP_VIEW, config },
    );

    expect(textOf(await outcome)).toBe(
      "The user saved the changes to Shop (id shop, postgres); agents have Ask before writes access.",
    );
  });
});
