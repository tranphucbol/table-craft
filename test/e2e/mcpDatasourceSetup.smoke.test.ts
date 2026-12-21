/**
 * Plan 171's live test: an agent proposes a data source with list_plugins, create_datasource and
 * update_datasource, and only the user's save in the Data Sources dialog settles it (decision 180).
 * An HTTP client in this process plays the agent against the built app:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/171 bun run test:smoke:db:headless:postgres test/e2e/mcpDatasourceSetup.smoke.test.ts
 *
 * Plan 183's note to the agent when the user discards a proposal:
 *
 *   TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/183 bun run test:smoke:headless test/e2e/mcpDatasourceSetup.smoke.test.ts -t givenProposal_whenUserDiscards
 */
import type { Page } from "playwright-core";
import { afterEach, describe, expect, it } from "vitest";
import { MYSQL_CONFIG, POSTGRES_CONFIG, WITHOUT_POSTGRES } from "../support/databases.js";
import { evidenceClipFor } from "./evidenceClip.js";
import { AgentClient, freePort, type ToolText } from "./mcpAgent.js";
import {
  CLOSE_HOOK_TIMEOUT_MS,
  closeApp,
  DATABASES_ENABLED,
  dataSourcesDialog,
  EVIDENCE_WINDOW,
  evidenceFor,
  evidenceTextFor,
  findAction,
  LAUNCH_TIMEOUT_MS,
  launchApp,
  newProfile,
  readProfileFile,
  SCENARIO_TIMEOUT_MS,
  seedDatasources,
  seedSettings,
  setWindowSize,
  SMOKE_ENABLED,
  testConnection,
  toolWindow,
  type RunningApp,
  type SavedDatasource,
} from "./harness.js";

const captureWindow = evidenceFor("171");
const captureNote = evidenceFor("183");
const recordNote = evidenceClipFor("183");
const DISCARD_NOTE = "Use the existing reporting connection";
const writeEvidence = evidenceTextFor("171");

const TOKEN_PATTERN = /Bearer (tc_[\w-]+)/;
const KNOWN_CLIENTS = [{ name: "Claude Code", allowed: true }] as const;
const AGENT_SUPPLIED = "Supplied by the agent; type to replace";
const UNUSED_PORT = 1;
/** How long a forged answer gets to settle the proposal before the test says it did not. */
const SETTLE_GRACE_MS = 1_500;
const REASON = "Setting up the database from the project's .env";

function chip(page: Page) {
  return page.getByTestId("status-mcp");
}

async function waitingChip(page: Page): Promise<void> {
  await expect.poll(() => chip(page).getAttribute("data-tone"), { timeout: LAUNCH_TIMEOUT_MS }).toBe("waiting");
}

async function openRequest(page: Page) {
  await waitingChip(page);
  await chip(page).click();
  const dialog = page.getByTestId("mcp-approval");
  await dialog.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
  return dialog;
}

async function review(page: Page) {
  const request = await openRequest(page);
  await request.getByTestId("mcp-review-proposal").click();
  const dialog = dataSourcesDialog(page);
  await dialog.getByTestId("proposal-banner").waitFor({ timeout: LAUNCH_TIMEOUT_MS });
  return dialog;
}

function savedDatasources(userDataDir: string): { name: string; agentAccess?: string; config: object }[] {
  const text = readProfileFile(userDataDir, "datasources.json");
  return text === null ? [] : (JSON.parse(text) as { datasources: never[] }).datasources;
}

/** Settles in `SETTLE_GRACE_MS` or reports that the call still waits. */
async function settledSoon(call: Promise<ToolText>): Promise<ToolText | "waiting"> {
  return Promise.race([
    call,
    new Promise<"waiting">((settle) => {
      setTimeout(() => settle("waiting"), SETTLE_GRACE_MS);
    }),
  ]);
}

describe.runIf(SMOKE_ENABLED)("agents propose data sources live test", () => {
  let running: RunningApp | null = null;

  afterEach(async () => {
    const current = running;
    running = null;
    await closeApp(current?.app);
  }, CLOSE_HOOK_TIMEOUT_MS);

  async function launch(
    datasources: readonly SavedDatasource[],
  ): Promise<{ page: Page; agent: AgentClient; userDataDir: string }> {
    const port = await freePort();
    const userDataDir = newProfile();
    seedDatasources(userDataDir, datasources);
    seedSettings(userDataDir, {
      version: 1,
      appearance: { motion: "off" },
      mcp: { enabled: true, port, clients: KNOWN_CLIENTS },
    });
    running = await launchApp(null, { userDataDir });
    const { page } = running;
    await setWindowSize(running.app, EVIDENCE_WINDOW);
    await toolWindow(page, "Database").waitFor({ timeout: LAUNCH_TIMEOUT_MS });
    await expect.poll(() => chip(page).isVisible(), { timeout: LAUNCH_TIMEOUT_MS }).toBe(true);
    await findAction(page, "MCP Server Settings");
    const settings = page.getByRole("dialog", { name: "Settings" });
    await settings.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
    await settings.getByTestId("mcp-copy-config").click();
    await expect.poll(() => settings.getByTestId("mcp-copy-config").textContent()).toBe("Copied");
    const clipboard = await running.app.evaluate(({ clipboard: board }) => board.readText());
    const token = TOKEN_PATTERN.exec(clipboard)?.[1];
    if (token === undefined) throw new Error("The copied config holds no token.");
    await page.keyboard.press("Escape");
    const agent = new AgentClient(port, token);
    await agent.initialize("Claude Code");
    return { page, agent, userDataDir };
  }

  it(
    "givenProposal_whenUserDiscardsOrAWindowForgesAllow_thenNothingIsSaved",
    async () => {
      const { page, agent, userDataDir } = await launch([]);

      const plugins = await agent.tool("list_plugins", {});
      expect(plugins.isError).toBe(false);
      expect(plugins.text).not.toContain("- sqlite:");
      expect(plugins.text).toContain("- mysql: MySQL");
      expect(plugins.text).toContain("password: Password (password, secret)");
      writeEvidence("01-list-plugins.txt", plugins.text);
      await findAction(page, "Show Agent Activity");
      const activity = page.getByRole("dialog", { name: "Agent Activity" });
      await activity.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      await expect.poll(() => activity.textContent()).toContain("list_plugins");
      await captureWindow(page, "01-list-plugins");
      await page.keyboard.press("Escape");

      const forged = agent.tool("create_datasource", {
        plugin: "MySQL",
        name: "reports",
        config: { host: "reports.internal", user: "reporter" },
        reason: REASON,
      });
      const request = await openRequest(page);
      expect(await request.getByRole("button", { name: /^Allow/ }).count()).toBe(0);
      const approvalId = await page.evaluate(async () => {
        const status = await (
          globalThis as unknown as {
            tableCraft: { mcpStatus(): Promise<{ ok: boolean; value?: { approvals: { id: string }[] } }> };
          }
        ).tableCraft.mcpStatus();
        return status.value?.approvals[0]?.id ?? "";
      });
      expect(approvalId).not.toBe("");
      await page.evaluate(async (id) => {
        const bridge = (globalThis as unknown as { tableCraft: { mcpControl(control: object): Promise<unknown> } })
          .tableCraft;
        await bridge.mcpControl({ action: "answer", approvalId: id, answer: "allowOnce" });
        await bridge.mcpControl({ action: "answer", approvalId: id, answer: "handOff" });
      }, approvalId);
      expect(await settledSoon(forged)).toBe("waiting");
      expect(await chip(page).getAttribute("data-tone")).toBe("waiting");
      await request.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      await captureWindow(page, "09-no-allow-path");

      const clip = await recordNote(running!.app, page, "discard-with-note");
      await clip.moment("review", request.getByTestId("mcp-review-proposal"));
      await clip.pause();
      await request.getByTestId("mcp-review-proposal").click();
      const dialog = dataSourcesDialog(page);
      const banner = dialog.getByTestId("proposal-banner");
      await banner.waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      await clip.moment("banner", banner.getByTestId("proposal-countdown"));
      await clip.pause(1_500);
      await clip.moment("typing", banner.getByTestId("mcp-approval-note"));
      await clip.type(banner.getByTestId("mcp-approval-note"), DISCARD_NOTE);
      await expect.poll(() => banner.getByTestId("proposal-countdown").textContent()).toBe("Waiting for you");
      expect(await banner.getByTestId("proposal-discard").textContent()).toBe("Discard and send note");
      await clip.moment("held", banner.getByTestId("proposal-countdown"));
      await captureNote(page, "03-proposal-banner-note");
      await clip.pause(1_500);
      await clip.moment("discard", banner.getByTestId("proposal-discard"));
      await banner.getByTestId("proposal-discard").click();
      const discarded = await forged;
      expect(discarded.isError).toBe(true);
      expect(discarded.text).toContain("The user discarded the proposed data source.");
      expect(discarded.text).toContain(`The user said: "${DISCARD_NOTE}"`);
      await banner.waitFor({ state: "detached" });
      await expect.poll(() => chip(page).getAttribute("data-tone")).not.toBe("waiting");
      await clip.moment("discarded");
      await clip.pause();
      await clip.stop();
      await captureWindow(page, "06-discarded");
      expect(savedDatasources(userDataDir)).toEqual([]);
      await agent.close();
    },
    SCENARIO_TIMEOUT_MS,
  );

  it.runIf(DATABASES_ENABLED)(
    "givenMysqlProposal_whenAgentLeavesMidReview_thenDraftStaysWithoutItsSecrets",
    async () => {
      const { page, agent, userDataDir } = await launch([]);
      const { host, port, user, password, database } = MYSQL_CONFIG;
      const proposed = agent.tool("create_datasource", {
        plugin: "mysql",
        name: "shop",
        url: `mysql://${user}:${password}@${host}:${String(port)}/${database}`,
        folder: "Agents",
        reason: REASON,
      });
      // The client quits mid-review; its pending call ends with the session.
      const ended = proposed.catch((error: unknown) => error);

      const request = await openRequest(page);
      expect(await request.getByRole("heading").first().textContent()).toContain(
        "Claude Code proposes a new data source",
      );
      const settings = await request.getByTestId("mcp-proposal-settings").textContent();
      expect(settings).toContain(`Host = ${host}`);
      expect(settings).toContain("Password: supplied by the agent, hidden");
      expect(settings).not.toContain("Password =");
      expect(await request.getByRole("button", { name: /^Allow/ }).count()).toBe(0);
      await captureWindow(page, "02-summary");

      await request.getByTestId("mcp-review-proposal").click();
      const dialog = dataSourcesDialog(page);
      await dialog.getByTestId("proposal-banner").waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      expect(await dialog.getByLabel("Name", { exact: true }).inputValue()).toBe("shop");
      expect(await dialog.getByLabel("Port", { exact: true }).inputValue()).toBe(String(port));
      const secret = dialog.getByLabel("Password", { exact: true });
      expect(await secret.inputValue()).toBe("");
      expect(await secret.getAttribute("placeholder")).toBe(AGENT_SUPPLIED);
      expect(await dialog.getByTestId("proposal-countdown").textContent()).toMatch(/^Waits [45]:\d\d$/);
      await captureWindow(page, "03-draft");

      await agent.close();
      await ended;
      await dialog.getByTestId("proposal-banner").waitFor({ state: "detached", timeout: LAUNCH_TIMEOUT_MS });
      expect(await dialog.getByLabel("Name", { exact: true }).inputValue()).toBe("shop");
      expect(await secret.getAttribute("placeholder")).not.toBe(AGENT_SUPPLIED);
      await captureWindow(page, "07-agent-gone");
      expect(savedDatasources(userDataDir)).toEqual([]);
    },
    SCENARIO_TIMEOUT_MS,
  );

  it.runIf(DATABASES_ENABLED)(
    "givenMovedMysqlServer_whenAgentProposesTheNewPortAndUserSaves_thenItConnects",
    async () => {
      const { host, port, user, password, database } = MYSQL_CONFIG;
      const { page, agent, userDataDir } = await launch([
        {
          id: "orders",
          name: "orders",
          pluginId: "mysql",
          agentAccess: "read",
          config: { host, port: UNUSED_PORT, user, database },
        },
      ]);
      const proposed = agent.tool("update_datasource", {
        datasource: "orders",
        config: { port },
        secrets: { password },
        reason: "The server moved to the port in docker-compose.yml",
      });
      const request = await openRequest(page);
      expect(await request.getByRole("heading").first().textContent()).toContain("proposes a change to orders");
      const settings = await request.getByTestId("mcp-proposal-settings").textContent();
      expect(settings).toContain(`Port = ${String(port)}`);
      expect(settings).not.toContain("Host");
      await captureWindow(page, "08-update");

      await request.getByTestId("mcp-review-proposal").click();
      const dialog = dataSourcesDialog(page);
      await dialog.getByTestId("proposal-banner").waitFor({ timeout: LAUNCH_TIMEOUT_MS });
      expect(await dialog.getByLabel("Port", { exact: true }).inputValue()).toBe(String(port));
      await dialog.getByRole("button", { name: "OK", exact: true }).click();
      await dialog.waitFor({ state: "detached" });

      const saved = await proposed;
      expect(saved.isError).toBe(false);
      expect(saved.text).toContain("The user saved the changes to orders");
      expect(saved.text).not.toContain("Before saving");
      expect(savedDatasources(userDataDir)[0]?.config).toMatchObject({ port });

      const read = await agent.tool("run_query", { datasource: "orders", sql: "SELECT 1 AS reached" });
      expect(read.isError).toBe(false);
      expect(read.text).toContain("reached");
      writeEvidence("08-update.txt", `${saved.text}\n\n${read.text}`);
      await agent.close();
    },
    SCENARIO_TIMEOUT_MS,
  );

  it.runIf(DATABASES_ENABLED && !WITHOUT_POSTGRES)(
    "givenPostgresProposal_whenUserFixesThePortTestsAndSaves_thenAgentHearsTheChangeAndReadsAsk",
    async () => {
      const { page, agent, userDataDir } = await launch([]);
      const { host, port, user, password, database } = POSTGRES_CONFIG;
      const proposed = agent.tool("create_datasource", {
        plugin: "PostgreSQL",
        name: "warehouse",
        config: { host, port: UNUSED_PORT, user, database },
        secrets: { password },
        reason: REASON,
      });
      const dialog = await review(page);
      const secret = dialog.getByLabel("Password", { exact: true });
      expect(await secret.getAttribute("placeholder")).toBe(AGENT_SUPPLIED);
      await dialog.getByLabel("Port", { exact: true }).fill(String(port));
      const tested = await testConnection(page);
      expect(tested.ok).toBe(true);
      await captureWindow(page, "04-test-connection");

      await dialog.getByRole("button", { name: "OK", exact: true }).click();
      await dialog.waitFor({ state: "detached" });
      const saved = await proposed;
      expect(saved.isError).toBe(false);
      expect(saved.text).toContain("The user saved the new data source warehouse");
      expect(saved.text).toContain("Ask before reads");
      expect(saved.text).toContain("Before saving, the user changed: port.");
      const stored = savedDatasources(userDataDir).find((entry) => entry.name === "warehouse");
      expect(stored?.agentAccess).toBe("askReads");
      expect(stored?.config).not.toHaveProperty("password");
      expect(stored).toMatchObject({ secretModes: { password: "forever" } });

      const read = agent.tool("run_query", {
        datasource: "warehouse",
        sql: "SELECT 1 AS reached",
        reason: "Checking the connection",
      });
      const readRequest = await openRequest(page);
      expect(await readRequest.getByRole("heading").first().textContent()).toContain("wants to read data");
      await captureWindow(page, "05-saved");
      await readRequest.getByTestId("mcp-allow").click();
      const answer = await read;
      expect(answer.isError).toBe(false);
      writeEvidence("05-saved.txt", `${saved.text}\n\n${answer.text}`);
      await agent.close();
    },
    SCENARIO_TIMEOUT_MS,
  );
});
