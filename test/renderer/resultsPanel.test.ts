import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ClassifiedStatement,
  ColumnMeta,
  ExecutedStatement,
  ExplainedPlan,
  KeySource,
  OnErrorChoice,
  OpenedSession,
} from "@table-craft/desktop/engine/protocol.js";
import { ACTION_IDS, APP_ACTIONS, type ResultArgs } from "@table-craft/desktop/renderer/actions/appActions.js";
import type { Action } from "@table-craft/desktop/renderer/actions/registry.js";
import {
  RESULT_TAB_ACTION_IDS,
  RESULT_TAB_ACTIONS,
  type CloseResultArgs,
} from "@table-craft/desktop/renderer/actions/resultTabActions.js";
import { EngineRequestError, type EngineClient } from "@table-craft/desktop/renderer/engine/client.js";
import { EMPTY_BUFFER } from "@table-craft/desktop/renderer/model/editBuffer.js";
import { selectCell } from "@table-craft/desktop/renderer/model/gridSelection.js";
import { CLOSE_REFUSED, pendingResults } from "@table-craft/desktop/renderer/state/consoleEdits.js";
import {
  createConsolesStore,
  OUTPUT_TAB,
  useConsoles,
  type ConsoleSession,
  type PendingEditsAnswer,
  type PendingEditsRequest,
} from "@table-craft/desktop/renderer/state/consoles.js";
import type { Tab } from "@table-craft/desktop/renderer/state/tabs.js";
import { IDLE_CONTEXT } from "./support.js";

const ID = "c1";
const THREE = "SELECT 1; SELECT 2; SELECT 3";

function meta(name: string, position: number): ColumnMeta {
  return { name, position, type: "text", nullable: false, default: null, comment: null, autoIncrement: false };
}

function split(text: string): ClassifiedStatement[] {
  const statements: ClassifiedStatement[] = [];
  let start = 0;
  for (const piece of text.split(";")) {
    const sql = piece.trim();
    const from = start + piece.indexOf(sql);
    if (sql !== "") {
      statements.push({ from, to: from + sql.length, sql, kind: "read", destructive: null, parameters: [] });
    }
    start += piece.length + 1;
  }
  return statements;
}

const KEY: KeySource = { database: 0, key: { text: "user:42", hex: null }, type: "hash", whole: true };
const PLAN: ExplainedPlan = { statement: "EXPLAIN SELECT 1", analyzed: false, roots: [], summary: [], raw: "" };

function engineError(message: string): EngineRequestError {
  return new EngineRequestError({ code: "statementFailed", message, hint: "" });
}

/** Two rows a statement, none for USE; FAIL fails, INCR answers a reply, LONG keeps a cursor whose next rows never come, HGETALL reads a key whose apply fails. */
function fakeEngine() {
  const released: string[] = [];
  const submitted: string[] = [];
  const keys = new Set<string>();
  let handles = 0;
  let failFetch: (error: Error) => void = () => undefined;
  const gates = new Map<string, Promise<void>>();
  /** Keeps every call of `type` waiting until the returned function runs. */
  const hold = (type: string): (() => void) => {
    let open: () => void = () => undefined;
    gates.set(type, new Promise((resolve) => (open = resolve)));
    return () => {
      gates.delete(type);
      open();
    };
  };
  const answerTo = (type: string, params: Record<string, unknown>): Promise<unknown> => {
    switch (type) {
      case "session.open": {
        const opened: OpenedSession = {
          sessionId: "s1",
          pluginName: "fake",
          capabilities: ["sql", "transactions", "explain"],
          serverVersion: "1",
          serverBrand: null,
          namespace: ["shop"],
          serverTimeout: null,
          cancelReach: null,
        };
        return Promise.resolve(opened);
      }
      case "script.split":
        return Promise.resolve(split(String(params.text)));
      case "statement.execute": {
        const sql = String(params.sql);
        if (sql.startsWith("FAIL")) return Promise.reject(engineError("no such table"));
        const long = sql.startsWith("LONG");
        const rows = sql.startsWith("USE")
          ? []
          : [
              ["1", "first"],
              ["2", "second"],
            ];
        const handle = `h${String(++handles)}`;
        const key = sql.startsWith("HGETALL");
        if (key) keys.add(handle);
        const columns = key ? [meta("field", 1), meta("value", 2)] : [meta("id", 1), meta("label", 2)];
        const result: ExecutedStatement = {
          handle,
          columns: rows.length === 0 ? [] : columns,
          typeClasses: rows.length === 0 ? [] : ["text", "text"],
          rowCount: rows.length,
          complete: !long,
          cursorOpen: long,
          rowsAffected: null,
          firstWindow: { offset: 0, rows },
          transactionOpen: false,
        };
        return Promise.resolve(
          sql.startsWith("INCR") ? { ...result, reply: { value: 7, text: "(integer) 7" } } : result,
        );
      }
      case "result.fetchMore":
        return new Promise((_resolve, reject) => {
          failFetch = reject;
        });
      case "sql.explainable":
        return Promise.resolve({ ok: true, writes: false });
      case "statement.explain":
        return Promise.resolve({ plan: PLAN, transactionOpen: false });
      case "keyspace.apply":
        return Promise.reject(engineError("user:42 changed since it was read"));
      case "result.editable":
        if (keys.has(String(params.handle))) {
          return Promise.resolve({
            editable: { identity: [] },
            columns: [meta("field", 1), meta("value", 2)],
            readOnlyColumns: [false, false],
            key: KEY,
          });
        }
        return Promise.resolve({
          editable: { identity: ["id"] },
          columns: [meta("id", 1), meta("label", 2)],
          readOnlyColumns: [false, false],
        });
      case "edits.preview":
        return Promise.resolve(["UPDATE t"]);
      case "edits.submit":
        submitted.push(String(params.handle));
        return Promise.resolve({ statements: ["UPDATE t"], rowsAffected: 1, transactionOpen: false });
      case "namespace.switchStatement":
        return Promise.resolve({ sql: "USE archive", transactional: false });
      case "result.release":
        released.push(String(params.handle));
        return Promise.resolve(null);
      case "result.sort":
        return Promise.resolve({ sort: params.keys });
      default:
        return Promise.resolve(null);
    }
  };
  const call = vi.fn((type: string, params: Record<string, unknown>): Promise<unknown> => {
    const gate = gates.get(type);
    return gate === undefined ? answerTo(type, params) : gate.then(() => answerTo(type, params));
  });
  const calls = (type: string) => call.mock.calls.filter(([called]) => called === type).length;
  return {
    client: { call } as unknown as EngineClient,
    hold,
    calls,
    released,
    submitted,
    /** A new engine process numbers its results from the start again. */
    restart: () => {
      handles = 0;
    },
    failFetch: (error: Error) => failFetch(error),
  };
}

async function ran(sql: string, answer: PendingEditsAnswer | null = null, onError: OnErrorChoice = "stop") {
  const engine = fakeEngine();
  const askPendingEdits = vi.fn((_request: PendingEditsRequest) => Promise.resolve(answer));
  const store = createConsolesStore({
    connect: () => Promise.resolve(engine.client),
    now: () => 0,
    clock: () => 0,
    askPendingEdits,
    onError: () => onError,
  });
  await store.getState().open(ID, "pg", { sql });
  await store.getState().run(ID, "all");
  const session = () => {
    const current = store.getState().consoles[ID];
    if (current === undefined) throw new Error("console c1 is gone");
    return current;
  };
  const tab = (index: number) => {
    const result = session().results[index];
    if (result === undefined) throw new Error(`no result ${String(index)}`);
    return result.id;
  };
  const edit = async (resultId: string) => {
    await store.getState().checkEditable(ID, resultId);
    store.getState().select(ID, resultId, selectCell({ row: 0, column: 1 }));
    store.getState().beginEdit(ID, resultId, { row: 0, column: 1 }, "x");
    store.getState().commitEdit(ID, resultId);
  };
  return { ...engine, store, session, tab, edit, askPendingEdits, state: store.getState() };
}

describe("closing result tabs", () => {
  it("givenMiddleTabSelected_whenClosed_thenTheNextTabIsSelectedAndItsRowsAreReleased", async () => {
    const { state, session, tab, released } = await ran(THREE);
    const [first, second, third] = [tab(0), tab(1), tab(2)];
    state.showResult(ID, second);

    expect(await state.closeResults(ID, [second])).toBe(true);

    expect(session().results.map((result) => result.id)).toEqual([first, third]);
    expect(session().activeResult).toBe(third);
    expect(released).toEqual(["h2"]);
  });

  it("givenLastTabSelected_whenClosed_thenThePreviousOneAndAtLastOutput", async () => {
    const { state, session, tab } = await ran("SELECT 1; SELECT 2");
    const [first, second] = [tab(0), tab(1)];
    state.showResult(ID, second);

    await state.closeResults(ID, [second]);
    expect(session().activeResult).toBe(first);

    await state.closeResults(ID, [first]);
    expect(session().activeResult).toBe(OUTPUT_TAB);
    expect(session().results).toEqual([]);
  });

  it("givenAnotherTabSelected_whenATabCloses_thenTheSelectionStays", async () => {
    const { state, session, tab } = await ran(THREE);
    const third = tab(2);
    state.showResult(ID, third);

    await state.closeResults(ID, [tab(0)]);
    expect(session().activeResult).toBe(third);

    state.showResult(ID, OUTPUT_TAB);
    await state.closeResults(ID, [third]);
    expect(session().activeResult).toBe(OUTPUT_TAB);
  });

  it("givenPlanTab_whenClosed_thenNothingIsReleased", async () => {
    const { state, session, tab, released } = await ran("SELECT 1");
    await state.explain(ID, false);
    released.length = 0;
    expect(session().results.map((result) => result.kind)).toEqual(["plan"]);

    expect(await state.closeResults(ID, [tab(0)])).toBe(true);

    expect(session().results).toEqual([]);
    expect(released).toEqual([]);
  });

  it("givenPendingEdits_whenThePromptIsCancelled_thenEveryTabStays", async () => {
    const { state, session, tab, edit, askPendingEdits, released } = await ran(THREE);
    const ids = [tab(0), tab(1), tab(2)];
    await edit(tab(1));
    const before = session().activeResult;

    expect(await state.closeResults(ID, ids)).toBe(false);

    expect(askPendingEdits).toHaveBeenCalledWith({ changes: 1, verb: "close the tabs" });
    expect(session().results.map((result) => result.id)).toEqual(ids);
    expect(session().activeResult).toBe(before);
    expect(pendingResults(session())).toEqual([ids[1]]);
    expect(released).toEqual([]);
  });

  it("givenPendingEditsInAnotherTab_whenClosed_thenNothingIsAsked", async () => {
    const { state, tab, edit, askPendingEdits } = await ran(THREE);
    await edit(tab(1));

    expect(await state.closeResults(ID, [tab(0)])).toBe(true);
    expect(askPendingEdits).not.toHaveBeenCalled();
  });

  it.each([
    ["discard", []],
    ["submit", ["h1"]],
  ] as const)("givenPendingEdits_whenAnswered_%s_thenTheTabCloses", async (answer, sent) => {
    const { state, session, tab, edit, askPendingEdits, submitted } = await ran("SELECT 1", answer);
    await edit(tab(0));

    expect(await state.closeResults(ID, [tab(0)])).toBe(true);

    expect(askPendingEdits).toHaveBeenCalledWith({ changes: 1, verb: "close the tab" });
    expect(submitted).toEqual(sent);
    expect(session().results).toEqual([]);
    expect(pendingResults(session())).toEqual([]);
  });

  it("givenRowsStillFetching_whenTheTabCloses_thenItsLateErrorIsNotReported", async () => {
    const { state, session, tab, released, failFetch } = await ran("LONG 1");
    const fetching = state.fetchMore(ID, tab(0), false);
    await state.closeResults(ID, [tab(0)]);
    state.setResultsHidden(ID, true);
    const lines = session().output.length;

    failFetch(engineError("No result with handle h1"));
    await fetching;

    expect(released).toEqual(["h1"]);
    expect(session().error).toBeNull();
    expect(session().output).toHaveLength(lines);
    expect(session().resultsHidden).toBe(true);
  });
});

describe("closing a tab with unsubmitted edits while its console works", () => {
  it("givenAStatementRunning_whenAnEditedTabCloses_thenItStaysAndTheConsoleSaysWhy", async () => {
    const { state, session, tab, edit, hold, askPendingEdits, released } = await ran("SELECT 1; SELECT 2", "submit");
    const [edited, other] = [tab(0), tab(1)];
    await edit(edited);
    state.togglePin(ID, edited);
    state.togglePin(ID, other);
    state.showResult(ID, other);
    const finish = hold("statement.execute");
    const running = state.run(ID, "all");
    await vi.waitFor(() => expect(session().status).toBe("running"));
    askPendingEdits.mockClear();
    released.length = 0;

    expect(await state.closeResults(ID, [edited])).toBe(false);

    expect(askPendingEdits).not.toHaveBeenCalled();
    expect(released).toEqual([]);
    expect(pendingResults(session())).toEqual([edited]);
    expect(session().closeRefused).toBe(true);
    expect(session().error).toBeNull();
    expect(session().activeResult).toBe(other);
    expect(session().output.at(-1)?.message).toBe(CLOSE_REFUSED.message);

    expect(await state.closeResults(ID, [other])).toBe(true);

    finish();
    await running;
    expect(session().closeRefused).toBe(false);
  });

  it("givenASubmitInFlight_whenItsTabCloses_thenNothingIsAskedAndTheTabStays", async () => {
    const { state, session, tab, edit, hold, askPendingEdits, submitted } = await ran("SELECT 1", "discard");
    const edited = tab(0);
    await edit(edited);
    const finish = hold("edits.preview");
    const submitting = state.submitEdits(ID, edited);
    await vi.waitFor(() => expect(session().edits[edited]?.submitting).toBe(true));

    expect(await state.closeResults(ID, [edited])).toBe(false);

    expect(askPendingEdits).not.toHaveBeenCalled();
    expect(session().closeRefused).toBe(true);
    expect(session().error).toBeNull();
    finish();
    await submitting;
    expect(submitted).toEqual(["h1"]);
    expect(session().closeRefused).toBe(false);
    expect(await state.closeResults(ID, [edited])).toBe(true);
  });

  it.each(["discard", "submit"] as const)(
    "givenARunStartsWhileAsked_whenAnswered_%s_thenTheTabAndItsEditsStay",
    async (answer) => {
      const { state, session, tab, edit, hold, askPendingEdits, submitted } = await ran("SELECT 1; SELECT 2");
      const [edited, other] = [tab(0), tab(1)];
      await edit(edited);
      const finish = hold("statement.execute");
      let running: Promise<unknown> = Promise.resolve();
      askPendingEdits.mockImplementation(() => {
        running = state.rerun(ID, other);
        return Promise.resolve(answer);
      });

      expect(await state.closeResults(ID, [edited])).toBe(false);

      expect(session().closeRefused).toBe(true);
      expect(session().error).toBeNull();
      expect(submitted).toEqual([]);
      expect(pendingResults(session())).toEqual([edited]);
      finish();
      await running;
    },
  );

  it("givenTextTypedInTheValuePanel_whenTheTabCloses_thenItIsCountedAndAskedAbout", async () => {
    const { state, session, tab, askPendingEdits } = await ran("SELECT 1");
    const only = tab(0);
    await state.checkEditable(ID, only);
    state.editPanel(ID, only, { row: 0, column: 1 }, "typed");

    expect(await state.closeResults(ID, [only])).toBe(false);

    expect(askPendingEdits).toHaveBeenCalledWith({ changes: 1, verb: "close the tab" });
    expect(pendingResults(session())).toEqual([only]);
  });
});

describe("closing once the console is free again", () => {
  it("givenTwoEditedTabs_whenBothCloseAndAreSubmitted_thenBothAreSavedAndClosed", async () => {
    const { state, session, tab, edit, submitted } = await ran("SELECT 1; SELECT 2", "submit");
    const both = [tab(0), tab(1)];
    for (const id of both) await edit(id);

    expect(await state.closeResults(ID, both)).toBe(true);

    expect(submitted).toEqual(["h1", "h2"]);
    expect(session().results).toEqual([]);
    expect(session().closeRefused).toBe(false);
  });

  it("givenATabSubmittedInTheBackground_whenAnotherEditedTabCloses_thenItIsAskedAbout", async () => {
    const { state, session, tab, edit, hold, askPendingEdits } = await ran("SELECT 1; SELECT 2", "discard");
    const [first, second] = [tab(0), tab(1)];
    for (const id of [first, second]) await edit(id);
    state.showResult(ID, first);
    const finish = hold("statement.execute");
    const submitting = state.submitEdits(ID, first);
    await vi.waitFor(() => expect(session().edits[first]?.buffer).toEqual(EMPTY_BUFFER));
    state.showResult(ID, second);
    finish();
    await submitting;

    expect(await state.closeResults(ID, [second])).toBe(true);

    expect(askPendingEdits).toHaveBeenCalledWith({ changes: 1, verb: "close the tab" });
    expect(session().results.map((result) => result.id)).toEqual([first]);
  });

  it.each(["fails", "loses the connection"])(
    "givenACloseRefusedDuringAKeyApply_whenTheApply_%s_thenTheRefusalGoes",
    async (end) => {
      const { state, session, tab, edit, hold, calls } = await ran("HGETALL user:42");
      const key = tab(0);
      await edit(key);
      const finish = hold("keyspace.apply");
      const applying = state.submitEdits(ID, key);
      await vi.waitFor(() => expect(calls("keyspace.apply")).toBe(1));
      expect(await state.closeResults(ID, [key])).toBe(false);
      expect(session().closeRefused).toBe(true);

      if (end === "loses the connection") state.detach("pg", null);
      finish();
      await applying;

      expect(session().closeRefused).toBe(false);
      expect(session().error).toBeNull();
    },
  );

  it("givenARunAskingAboutItsError_whenACloseIsRefusedAndTheRunStops_thenItsErrorIsStillShown", async () => {
    const { state, session, tab, edit } = await ran("SELECT 1", null, "ask");
    const edited = tab(0);
    await edit(edited);
    state.togglePin(ID, edited);
    state.setSql(ID, "FAIL 1; SELECT 2");
    const running = state.run(ID, "all");
    await vi.waitFor(() => expect(session().question).not.toBeNull());

    expect(await state.closeResults(ID, [edited])).toBe(false);
    expect(session().closeRefused).toBe(true);
    state.answerError(ID, "stop");
    await running;

    expect(session().error?.message).toBe("no such table");
    expect(session().closeRefused).toBe(false);
  });
});

describe("closing beside pinned tabs and reruns", () => {
  it("givenPinnedTabsOnBothSides_whenTheRestCloses_thenTheNextOneLeftIsSelected", async () => {
    const { state, session, tab } = await ran("SELECT 1; SELECT 2; SELECT 3; SELECT 4; SELECT 5");
    const [first, second, third, fourth, fifth] = [tab(0), tab(1), tab(2), tab(3), tab(4)];
    state.showResult(ID, third);

    await state.closeResults(ID, [first, third]);
    expect(session().activeResult).toBe(fourth);

    state.showResult(ID, fifth);
    await state.closeResults(ID, [fifth]);
    expect(session().activeResult).toBe(fourth);
    expect(session().results.map((result) => result.id)).toEqual([second, fourth]);
  });

  it("givenARerunSortingItsRows_whenTheTabCloses_thenTheNewRowsAreReleased", async () => {
    const { state, tab, hold, calls, released } = await ran("SELECT 1");
    const only = tab(0);
    await state.sort(ID, only, [{ column: 1, direction: "asc" }]);
    const sorted = calls("result.sort");
    const finish = hold("result.sort");
    const running = state.rerun(ID, only);
    await vi.waitFor(() => expect(calls("result.sort")).toBe(sorted + 1));

    await state.closeResults(ID, [only]);
    finish();
    await running;

    expect(released).toContain("h2");
  });
});

describe("clearing Output", () => {
  it("givenLines_whenCleared_thenEmptyAndTheTabsStay", async () => {
    const { state, session, released } = await ran("SELECT 1");
    expect(session().output).not.toEqual([]);

    state.clearOutput(ID);

    expect(session().output).toEqual([]);
    expect(session().results).toHaveLength(1);
    expect(released).toEqual([]);
  });

  it("givenRepliesOnlyInOutput_whenCleared_thenReleasedUnlessATabShowsThem", async () => {
    const { state, session, released } = await ran("INCR a; INCR b");
    const line = session().output.find((entry) => entry.result?.executed.handle === "h1");
    if (line === undefined) throw new Error("no reply line");
    state.showReply(ID, line.id);

    state.clearOutput(ID);

    expect(released).toEqual(["h2"]);
  });

  it("givenRepliesOfAnEngineThatIsGone_whenCleared_thenNoHandleOfTheNextOneIsReleased", async () => {
    const { state, session, released } = await ran("INCR a");

    state.detach("pg", null);
    expect(session().output.filter((entry) => entry.result !== undefined)).toEqual([]);
    await state.run(ID, "all");
    state.clearOutput(ID);

    expect(released).toEqual(["h2"]);
  });

  it("givenAStaleTab_whenAReplyOfTheNextEngineHasItsHandle_thenTheReplyIsShownAndReleasedOnItsOwn", async () => {
    const { state, session, tab, released, restart } = await ran("SELECT 1");
    const stale = tab(0);
    state.togglePin(ID, stale);
    state.detach("pg", null);
    restart();
    state.setSql(ID, "INCR a");
    await state.run(ID, "all");
    const line = session().output.find((entry) => entry.result?.executed.handle === "h1");
    if (line === undefined) throw new Error("no reply line");

    state.showReply(ID, line.id);
    expect(session().activeResult).not.toBe(stale);
    await state.closeResults(ID, [session().activeResult]);

    expect(released).toEqual(["h1"]);
  });
});

describe("hiding the results panel", () => {
  it.each([
    ["run", (state: Awaited<ReturnType<typeof ran>>["state"]) => state.run(ID, "all")],
    ["explain", (state: Awaited<ReturnType<typeof ran>>["state"]) => state.explain(ID, false)],
  ])("givenHidden_when_%s_thenShownAgain", async (_name, report) => {
    const { state, session } = await ran("SELECT 1");
    state.setResultsHidden(ID, true);
    expect(session().resultsHidden).toBe(true);

    await report(state);

    expect(session().resultsHidden).toBe(false);
  });

  it("givenHidden_whenAResultRunsAgain_thenShownAgain", async () => {
    const { state, session, tab } = await ran("SELECT 1");
    state.setResultsHidden(ID, true);

    await state.rerun(ID, tab(0));

    expect(session().resultsHidden).toBe(false);
  });

  it("givenHidden_whenARunFails_thenShownWithItsError", async () => {
    const { state, session } = await ran("FAIL");
    state.setResultsHidden(ID, true);

    await state.run(ID, "all");

    expect(session().error?.message).toBe("no such table");
    expect(session().resultsHidden).toBe(false);
  });

  it("givenHiddenAfterAFailure_whenTheConnectionCloses_thenOnlyANewErrorShowsIt", async () => {
    const { state, session } = await ran("FAIL");
    state.setResultsHidden(ID, true);

    state.detach("pg", null);
    expect(session().error?.message).toBe("no such table");
    expect(session().resultsHidden).toBe(true);

    state.detach("pg", { code: "connectionLost", message: "gone", hint: "" });
    expect(session().resultsHidden).toBe(false);
  });

  it("givenHidden_whenTheNamespaceSwitchesOrATabCloses_thenStaysHidden", async () => {
    const { state, session, tab } = await ran("SELECT 1");
    state.setResultsHidden(ID, true);

    await state.switchNamespace(ID, ["archive"]);
    await state.closeResults(ID, [tab(0)]);

    expect(session().results).toEqual([]);
    expect(session().resultsHidden).toBe(true);
  });
});

describe("result tab actions", () => {
  const original = useConsoles.getState();
  afterEach(() => useConsoles.setState(original, true));

  const action = (id: string) => {
    const found = [...RESULT_TAB_ACTIONS, ...APP_ACTIONS].find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error(`no action ${id}`);
    return found as Action<(CloseResultArgs & ResultArgs) | undefined>;
  };
  const enabled = (session: ConsoleSession, id: string, resultId?: string) =>
    action(id).when?.({ ...IDLE_CONTEXT, console: session }, resultId === undefined ? undefined : { resultId });

  it("givenOutputSelected_whenAskedForATab_thenItsOwnItemsAreEnabledAndOutputHasNone", async () => {
    const { state, session, tab } = await ran("SELECT 1");
    state.showResult(ID, OUTPUT_TAB);

    expect(enabled(session(), RESULT_TAB_ACTION_IDS.close)).toBe(false);
    expect(enabled(session(), RESULT_TAB_ACTION_IDS.close, tab(0))).toBe(true);
    expect(enabled(session(), ACTION_IDS.pinResult, tab(0))).toBe(true);
    expect(enabled(session(), RESULT_TAB_ACTION_IDS.closeOthers, tab(0))).toBe(false);
  });

  it("givenOnlyPinnedTabsLeft_whenAsked_thenCloseAllAndOthersAreDisabled", async () => {
    const { state, session, tab } = await ran("SELECT 1; SELECT 2");
    state.togglePin(ID, tab(1));

    expect(enabled(session(), RESULT_TAB_ACTION_IDS.closeOthers, tab(0))).toBe(false);
    expect(enabled(session(), RESULT_TAB_ACTION_IDS.closeOthers, tab(1))).toBe(true);
    expect(enabled(session(), RESULT_TAB_ACTION_IDS.closeAll)).toBe(true);

    await state.closeResults(ID, [tab(0)]);

    expect(enabled(session(), RESULT_TAB_ACTION_IDS.closeAll)).toBe(false);
    expect(enabled(session(), RESULT_TAB_ACTION_IDS.close, tab(0))).toBe(true);
  });

  it("givenAPinnedTab_whenOthersOrAllClose_thenItIsLeftOut", async () => {
    const { state, session, tab } = await ran(THREE);
    state.togglePin(ID, tab(1));
    const closeResults = vi.fn(() => Promise.resolve(true));
    useConsoles.setState({ closeResults });
    const activeTab: Tab = { kind: "console", id: ID, title: "console" };
    const context = { ...IDLE_CONTEXT, activeTab, console: session() };

    await action(RESULT_TAB_ACTION_IDS.closeOthers).run(context, { resultId: tab(0) });
    await action(RESULT_TAB_ACTION_IDS.closeAll).run(context, undefined);
    await action(RESULT_TAB_ACTION_IDS.close).run(context, { resultId: tab(1) });

    expect(closeResults.mock.calls).toEqual([
      [ID, [tab(2)]],
      [ID, [tab(0), tab(2)]],
      [ID, [tab(1)]],
    ]);
  });

  it.each([
    [false, 1],
    [true, 0],
  ])("givenTheTabCloses_%s_whenAsked_thenItsKeptCallbackRuns_%d_times", async (closes, times) => {
    const { session, tab } = await ran("SELECT 1");
    useConsoles.setState({ closeResults: () => Promise.resolve(closes) });
    const activeTab: Tab = { kind: "console", id: ID, title: "console" };
    const onKept = vi.fn();

    await action(RESULT_TAB_ACTION_IDS.close).run(
      { ...IDLE_CONTEXT, activeTab, console: session() },
      { resultId: tab(0), onKept },
    );

    expect(onKept).toHaveBeenCalledTimes(times);
  });

  it("givenOutput_whenEmptied_thenClearOutputIsDisabled", async () => {
    const { state, session } = await ran("SELECT 1");
    expect(enabled(session(), RESULT_TAB_ACTION_IDS.clearOutput)).toBe(true);

    state.clearOutput(ID);

    expect(enabled(session(), RESULT_TAB_ACTION_IDS.clearOutput)).toBe(false);
  });
});
