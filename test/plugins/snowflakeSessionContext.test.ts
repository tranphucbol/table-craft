import { describe, expect, it } from "vitest";
import type { ShowRow } from "@table-craft/plugin-snowflake/introspect";
import { snowflakeContext, warehouseDetail } from "@table-craft/plugin-snowflake/sessionContext";

function context(answers: Readonly<Record<string, readonly ShowRow[]>>, sent: string[] = []) {
  return snowflakeContext((sql) => {
    sent.push(sql);
    return Promise.resolve(answers[sql] ?? []);
  });
}

describe("Snowflake session context", () => {
  it("givenSession_whenSettingsRead_thenRoleAndWarehouse", async () => {
    const settings = await context({
      'SELECT CURRENT_ROLE() AS "role", CURRENT_WAREHOUSE() AS "warehouse"': [{ role: "ANALYST", warehouse: null }],
    }).settings();

    expect(settings).toEqual([
      { key: "role", label: "Role", current: "ANALYST" },
      { key: "warehouse", label: "Warehouse", current: null },
    ]);
  });

  it("givenAvailableRoles_whenOptionsRead_thenSortedNames", async () => {
    const options = await context({
      'SELECT CURRENT_AVAILABLE_ROLES() AS "roles"': [{ roles: '["PUBLIC","ANALYST","LOADER"]' }],
    }).options("role");

    expect(options.map((option) => option.value)).toEqual(["ANALYST", "LOADER", "PUBLIC"]);
  });

  it("givenWarehouses_whenOptionsRead_thenSizeAndStateAsDetail", async () => {
    const options = await context({
      "SHOW WAREHOUSES": [
        { name: "ANALYTICS_WH", size: "X-Small", state: "SUSPENDED" },
        { name: "LOAD_WH", size: "Medium", state: "STARTED" },
      ],
    }).options("warehouse");

    expect(options).toEqual([
      { value: "ANALYTICS_WH", detail: "X-Small, suspended" },
      { value: "LOAD_WH", detail: "Medium, running" },
    ]);
    expect(warehouseDetail({})).toBeNull();
  });

  it("givenLowerCaseWarehouse_whenSet_thenQuotedUse", async () => {
    const sent: string[] = [];

    await context({}, sent).set("warehouse", "adhoc wh");

    expect(sent).toEqual(['USE WAREHOUSE "adhoc wh"']);
  });

  it("givenUnknownKey_whenSet_thenNamesTheSettings", async () => {
    await expect(context({}).set("schema", "PUBLIC")).rejects.toThrow("pick Role or Warehouse");
  });
});
