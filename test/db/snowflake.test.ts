import snowflake from "@table-craft/plugin-snowflake";
import { PluginError, type Session } from "@table-craft/plugin-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { databaseEnabled, snowflakeConfig } from "../support/databases.js";
import { SNOWFLAKE_MANIFEST } from "../support/manifests.js";
import { dropScratch, openSnowflake, rows, scratchDatabaseName, seedScratch } from "../support/snowflakeScratch.js";

const CONFIG = snowflakeConfig();
const ENABLED = databaseEnabled("snowflake") && CONFIG !== null;
const DATABASE = scratchDatabaseName();
const SCHEMA_PATH = [DATABASE, "SHOP"] as const;
const VERSION = /^\d+\.\d+\.\d+/;
const CANCEL_AFTER_MS = 1_500;

describe.runIf(ENABLED)("Snowflake against the account in .env", () => {
  let session: Session;

  beforeAll(async () => {
    session = await openSnowflake(CONFIG!);
    await seedScratch(session, DATABASE);
  });

  afterAll(async () => {
    await dropScratch(session, DATABASE);
    await session.close();
  });

  it("givenKeyPair_whenConnected_thenVersionAndAManifestBrandId", () => {
    expect(session.serverVersion).toMatch(VERSION);
    expect(SNOWFLAKE_MANIFEST.brands?.map((brand) => brand.id)).toContain(session.serverBrand);
  });

  it("givenSeededSchema_whenListed_thenItIsCurrent", async () => {
    const namespaces = await session.services.schemaTree!.namespaces();

    expect(namespaces).toContainEqual(expect.objectContaining({ path: [...SCHEMA_PATH], kind: "schema" }));
    expect(await session.services.currentNamespace!.current()).toEqual([...SCHEMA_PATH]);
  });

  it("givenSeededSchema_whenDescribed_thenRelationsKeysAndRoutines", async () => {
    const catalog = await session.services.schemaTree!.describe(SCHEMA_PATH);
    const orders = catalog.relations.find((relation) => relation.name === "ORDERS");
    const items = catalog.relations.find((relation) => relation.name === "ORDER_ITEMS");

    expect(catalog.relations.map((relation) => relation.name)).toEqual([
      "CUSTOMERS",
      "OPEN_ORDERS",
      "ORDERS",
      "ORDER_ITEMS",
    ]);
    expect(orders?.primaryKey).toBeNull();
    expect(orders?.columns.find((column) => column.name === "SHIPPING")?.type).toBe("VARIANT");
    expect(orders?.foreignKeys[0]?.target.relation).toBe("CUSTOMERS");
    expect(items?.primaryKey?.columns).toEqual(["ORDER_ID", "LINE"]);
    expect(catalog.routines.map((routine) => routine.name)).toEqual(["NET_PRICE", "RESTOCK"]);
    expect(catalog.sequences.map((sequence) => sequence.name)).toEqual(["ORDER_NUMBERS"]);
  });

  it("givenTable_whenDefinitionRead_thenGetDdl", async () => {
    const ddl = await session.services.ddl!.definition(SCHEMA_PATH, "CUSTOMERS");

    expect(ddl).toMatch(/create or replace TABLE CUSTOMERS/i);
  });

  it("givenVariantColumn_whenRead_thenJson", async () => {
    const result = await rows(session, "SELECT SHIPPING, TOTAL, PLACED_ON FROM ORDERS ORDER BY ID");

    const [shipping, total, placedOn] = result[0] ?? [];

    expect(shipping).toMatchObject({ kind: "json" });
    expect(JSON.stringify(shipping)).toContain("GHN");
    expect([total, placedOn]).toEqual(["42.50", "2026-03-02"]);
  });

  it("givenUnenforcedKey_whenUpdatedByIt_thenEveryDuplicateCounts", async () => {
    const result = await session.execute("UPDATE ORDER_ITEMS SET QUANTITY = 2 WHERE ORDER_ID = 1 AND LINE = 1");

    expect(result.rowsAffected).toBe(2);
  });

  it("givenJoin_whenExplained_thenTableScansWithPartitions", async () => {
    const plan = await session.services.explain!.explain(
      "SELECT C.NAME, O.TOTAL FROM ORDERS O JOIN CUSTOMERS C ON C.ID = O.CUSTOMER_ID",
      { analyze: false },
    );
    const text = JSON.stringify(plan.roots);

    expect(plan.statement).toMatch(/^EXPLAIN USING JSON /);
    expect(text).toContain("TableScan");
    expect(text).toContain("ORDERS");
  });

  it("givenWarehouse_whenSetThroughContext_thenSettingsFollow", async () => {
    const context = session.services.sessionContext!;
    const before = await context.settings();
    const warehouses = await context.options("warehouse");
    const current = before.find((setting) => setting.key === "warehouse")?.current ?? null;

    expect(before.map((setting) => setting.key)).toEqual(["role", "warehouse"]);
    expect(warehouses.length).toBeGreaterThan(0);
    const target = warehouses[0]!.value;
    await context.set("warehouse", target);
    expect((await context.settings()).find((setting) => setting.key === "warehouse")?.current).toBe(target);
    if (current !== null) await context.set("warehouse", current);
  });

  it("givenRunningWait_whenCancelled_thenCancelledError", async () => {
    const running = session.execute("CALL SYSTEM$WAIT(30)");
    setTimeout(() => void session.services.cancel!.cancel(), CANCEL_AFTER_MS);

    await expect(running).rejects.toMatchObject({ code: "cancelled" });
    expect(await rows(session, "SELECT 1")).toEqual([[1]]);
  });

  it("givenServerTimeout_whenStatementRunsPast_thenTimedOut", async () => {
    const running = session.execute("CALL SYSTEM$WAIT(10)", [], { serverTimeoutMs: 1_000 });

    await expect(running).rejects.toBeInstanceOf(PluginError);
    await expect(running).rejects.toThrow("STATEMENT_TIMEOUT_IN_SECONDS");
  });

  it("givenManualTransaction_whenDdlRuns_thenTransactionEnds", async () => {
    const transactions = session.services.transactions!;
    await transactions.setMode("manual");
    try {
      await rows(session, "INSERT INTO CUSTOMERS (ID, NAME) VALUES (3, 'Quang Le')");
      expect(transactions.open).toBe(true);
      await rows(session, "CREATE TABLE SCRATCH (ID NUMBER)");
      expect(transactions.open).toBe(false);
    } finally {
      await transactions.setMode("auto");
    }
  });

  it("givenReadOnlySession_whenWriting_thenRefusedBeforeSending", async () => {
    const readOnly = await snowflake.connect(snowflake.connectionSchema.parse(CONFIG), { readOnly: true });
    try {
      await expect(readOnly.execute(`DELETE FROM "${DATABASE}".SHOP.ORDERS`)).rejects.toThrow("read-only");
    } finally {
      await readOnly.close();
    }
  });
});
