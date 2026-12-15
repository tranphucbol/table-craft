import { describe, expect, it, vi } from "vitest";
import type { SessionOption, SessionSetting } from "@table-craft/desktop/engine/protocol.js";
import { contextChoices } from "@table-craft/desktop/renderer/console/SessionContextPicker.js";
import { EngineRequestError, type EngineClient } from "@table-craft/desktop/renderer/engine/client.js";
import { createSessionContextStore, optionsKey } from "@table-craft/desktop/renderer/state/sessionContext.js";

const ROLE: SessionSetting = { key: "role", label: "Role", current: "ANALYST" };
const WAREHOUSE: SessionSetting = { key: "warehouse", label: "Warehouse", current: "ANALYTICS_WH" };
const WAREHOUSES: readonly SessionOption[] = [
  { value: "ANALYTICS_WH", detail: "X-Small, suspended" },
  { value: "LOAD_WH", detail: "Medium, running" },
];

function contextEngine(answer: (type: string, payload: Record<string, string>) => unknown) {
  const call = vi.fn((type: string, payload: Record<string, string>) => {
    try {
      return Promise.resolve(answer(type, payload));
    } catch (cause) {
      return Promise.reject(cause instanceof Error ? cause : new Error(String(cause)));
    }
  });
  const store = createSessionContextStore({ connect: () => Promise.resolve({ call } as unknown as EngineClient) });
  return { store, call };
}

describe("session context store", () => {
  it("givenSession_whenLoaded_thenSettingsKeptBySession", async () => {
    const { store, call } = contextEngine(() => [ROLE, WAREHOUSE]);

    await store.getState().load("shop-warehouse", "s1");

    expect(call).toHaveBeenCalledWith("sessionContext.settings", { sessionId: "s1" });
    expect(store.getState().settings.s1).toEqual([ROLE, WAREHOUSE]);
  });

  it("givenOpenedDropdown_whenListed_thenOptionsKeptBySessionAndSetting", async () => {
    const { store } = contextEngine(() => WAREHOUSES);

    await store.getState().list("shop-warehouse", "s1", "warehouse");

    expect(store.getState().options[optionsKey("s1", "warehouse")]).toEqual(WAREHOUSES);
  });

  it("givenPickedWarehouse_whenSet_thenSettingsTheEngineReadAfterwards", async () => {
    const after = { ...WAREHOUSE, current: "LOAD_WH" };
    const { store, call } = contextEngine(() => [ROLE, after]);

    await store.getState().set("shop-warehouse", "s1", "warehouse", "LOAD_WH");

    expect(call).toHaveBeenCalledWith("sessionContext.set", { sessionId: "s1", key: "warehouse", value: "LOAD_WH" });
    expect(store.getState().settings.s1).toEqual([ROLE, after]);
  });

  it("givenRefusedChange_whenSet_thenErrorKeptAndSettingsUnchanged", async () => {
    const { store } = contextEngine((type) => {
      if (type === "sessionContext.settings") return [ROLE, WAREHOUSE];
      throw new EngineRequestError({
        code: "statementFailed",
        message: "Role 'SYSADMIN' specified in the USE command is not granted to this user.",
        hint: "Check the name, and that the session's role may use it.",
      });
    });
    await store.getState().load("shop-warehouse", "s1");

    await store.getState().set("shop-warehouse", "s1", "role", "SYSADMIN");

    expect(store.getState().settings.s1).toEqual([ROLE, WAREHOUSE]);
    expect(store.getState().errors.s1?.code).toBe("statementFailed");
  });

  it("givenUseRoleRan_whenNoted_thenSettingsReplacedAndErrorCleared", async () => {
    const { store } = contextEngine(() => {
      throw new Error("offline");
    });
    await store.getState().load("shop-warehouse", "s1");

    store.getState().note("s1", [{ ...ROLE, current: "LOADER" }, WAREHOUSE]);

    expect(store.getState().settings.s1?.[0]?.current).toBe("LOADER");
    expect(store.getState().errors.s1).toBeUndefined();
  });

  it("givenClosedSession_whenForgotten_thenItsSettingsAndOptionsGo", async () => {
    const { store } = contextEngine((type) => (type === "sessionContext.options" ? WAREHOUSES : [ROLE, WAREHOUSE]));
    await store.getState().load("shop-warehouse", "s1");
    await store.getState().list("shop-warehouse", "s1", "warehouse");
    await store.getState().load("shop-warehouse", "s2");

    store.getState().forget("s1");

    expect(store.getState().settings.s1).toBeUndefined();
    expect(store.getState().options[optionsKey("s1", "warehouse")]).toBeUndefined();
    expect(store.getState().settings.s2).toEqual([ROLE, WAREHOUSE]);
  });
});

describe("session context choices", () => {
  it("givenNoWarehouse_whenListed_thenDisabledNoWarehouseFirst", () => {
    const choices = contextChoices({ ...WAREHOUSE, current: null }, WAREHOUSES);

    expect(choices[0]).toEqual({ value: "", label: "No warehouse", disabled: true });
    expect(choices.slice(1).map((choice) => choice.value)).toEqual(["ANALYTICS_WH", "LOAD_WH"]);
  });

  it("givenOptionsNotRead_whenListed_thenOnlyTheCurrentValue", () => {
    expect(contextChoices(WAREHOUSE, [])).toEqual([{ value: "ANALYTICS_WH", label: "ANALYTICS_WH" }]);
  });

  it("givenWarehouseDetail_whenListed_thenDetailBesideTheName", () => {
    expect(contextChoices(WAREHOUSE, WAREHOUSES)[1]).toEqual({
      value: "LOAD_WH",
      label: "LOAD_WH",
      detail: "Medium, running",
    });
  });
});
