import { describe, expect, it } from "vitest";
import { DefinitionNotFoundError } from "@table-craft/plugin-api";
import {
  columnType,
  routineOf,
  SHOW_ROW_LIMIT,
  snowflakeIntrospector,
  type ShowRow,
} from "@table-craft/plugin-snowflake/introspect";

const SCOPE = '"SHOP"."PUBLIC"';
const NUMBER = '{"type":"FIXED","precision":38,"scale":0,"nullable":false}';
const TEXT = '{"type":"TEXT","length":200,"nullable":true}';
const VARIANT = '{"type":"VARIANT","nullable":true}';

function column(table: string, name: string, dataType: string): ShowRow {
  return { table_name: table, column_name: name, data_type: dataType, "null?": "true", default: "", comment: "" };
}

const SCHEMA: Readonly<Record<string, readonly ShowRow[]>> = {
  "SHOW DATABASES": [
    { name: "SHOP", is_current: "Y" },
    { name: "SNOWFLAKE", is_current: "N" },
  ],
  "SHOW SCHEMAS IN ACCOUNT": [
    { database_name: "SHOP", name: "PUBLIC", is_current: "Y" },
    { database_name: "SHOP", name: "INFORMATION_SCHEMA", is_current: "N" },
    { database_name: "SNOWFLAKE", name: "ACCOUNT_USAGE", is_current: "N" },
  ],
  [`SHOW TABLES IN SCHEMA ${SCOPE}`]: [
    { name: "CUSTOMERS", comment: "" },
    { name: "ORDERS", comment: "One row per checkout" },
  ],
  [`SHOW VIEWS IN SCHEMA ${SCOPE}`]: [
    { name: "OPEN_ORDERS", is_materialized: "false" },
    { name: "DAILY_TOTALS", is_materialized: "true" },
  ],
  [`SHOW PRIMARY KEYS IN SCHEMA ${SCOPE}`]: [
    { table_name: "CUSTOMERS", constraint_name: "PK_CUSTOMERS", column_name: "ID", key_sequence: 1 },
  ],
  [`SHOW UNIQUE KEYS IN SCHEMA ${SCOPE}`]: [
    { table_name: "CUSTOMERS", constraint_name: "UQ_EMAIL", column_name: "EMAIL", key_sequence: 1 },
  ],
  [`SHOW IMPORTED KEYS IN SCHEMA ${SCOPE}`]: [
    {
      fk_table_name: "ORDERS",
      fk_name: "FK_CUSTOMER",
      fk_column_name: "CUSTOMER_ID",
      pk_database_name: "SHOP",
      pk_schema_name: "PUBLIC",
      pk_table_name: "CUSTOMERS",
      pk_column_name: "ID",
      key_sequence: 1,
      delete_rule: "NO ACTION",
      update_rule: "NO ACTION",
    },
  ],
  [`SHOW USER FUNCTIONS IN SCHEMA ${SCOPE}`]: [
    { name: "NET_PRICE", arguments: "NET_PRICE(NUMBER, FLOAT) RETURN FLOAT" },
  ],
  [`SHOW PROCEDURES IN SCHEMA ${SCOPE}`]: [
    { name: "RESTOCK", arguments: "RESTOCK(NUMBER, DEFAULT VARCHAR) RETURN VARCHAR", is_builtin: "N" },
    { name: "SYSTEM$WAIT", arguments: "SYSTEM$WAIT(NUMBER) RETURN VARCHAR", is_builtin: "Y" },
  ],
  [`SHOW SEQUENCES IN SCHEMA ${SCOPE}`]: [{ name: "ORDER_SEQ" }],
  [`SHOW COLUMNS IN SCHEMA ${SCOPE}`]: [
    column("CUSTOMERS", "ID", NUMBER),
    column("CUSTOMERS", "EMAIL", TEXT),
    column("ORDERS", "ID", NUMBER),
    column("ORDERS", "CUSTOMER_ID", NUMBER),
    column("ORDERS", "SHIPPING", VARIANT),
  ],
};

function runner(rows: Readonly<Record<string, readonly ShowRow[]>>, sent: string[] = []) {
  return (sql: string): Promise<readonly ShowRow[]> => {
    sent.push(sql);
    const answer = rows[sql];
    return answer === undefined ? Promise.reject(new Error(`unexpected ${sql}`)) : Promise.resolve(answer);
  };
}

describe("Snowflake introspection", () => {
  it("givenDatabasesAndSchemas_whenListed_thenDatabaseThenSchemaPathsWithSystemAndCurrent", async () => {
    const namespaces = await snowflakeIntrospector(runner(SCHEMA)).namespaces();

    expect(namespaces.map((namespace) => namespace.path.join("."))).toEqual([
      "SHOP",
      "SNOWFLAKE",
      "SHOP.PUBLIC",
      "SHOP.INFORMATION_SCHEMA",
      "SNOWFLAKE.ACCOUNT_USAGE",
    ]);
    expect(namespaces.filter((namespace) => namespace.system).map((namespace) => namespace.name)).toEqual([
      "SNOWFLAKE",
      "INFORMATION_SCHEMA",
      "ACCOUNT_USAGE",
    ]);
    expect(namespaces.filter((namespace) => namespace.current).map((namespace) => namespace.path)).toEqual([
      ["SHOP", "PUBLIC"],
    ]);
  });

  it("givenSchema_whenDescribed_thenRelationsKeysRoutinesAndSequences", async () => {
    const catalog = await snowflakeIntrospector(runner(SCHEMA)).describe(["SHOP", "PUBLIC"]);
    const relation = (name: string) => catalog.relations.find((candidate) => candidate.name === name);

    expect(catalog.relations.map((candidate) => [candidate.name, candidate.kind])).toEqual([
      ["CUSTOMERS", "table"],
      ["DAILY_TOTALS", "materializedView"],
      ["OPEN_ORDERS", "view"],
      ["ORDERS", "table"],
    ]);
    expect(relation("CUSTOMERS")?.primaryKey).toEqual({ name: "PK_CUSTOMERS", columns: ["ID"] });
    expect(relation("CUSTOMERS")?.uniqueKeys).toEqual([{ name: "UQ_EMAIL", columns: ["EMAIL"] }]);
    expect(relation("ORDERS")?.primaryKey).toBeNull();
    expect(relation("ORDERS")?.comment).toBe("One row per checkout");
    expect(relation("ORDERS")?.foreignKeys[0]?.target).toEqual({
      path: ["SHOP", "PUBLIC"],
      relation: "CUSTOMERS",
      columns: ["ID"],
    });
    expect(relation("ORDERS")?.columns.map((meta) => [meta.name, meta.type, meta.nullable])).toEqual([
      ["ID", "NUMBER(38,0)", false],
      ["CUSTOMER_ID", "NUMBER(38,0)", false],
      ["SHIPPING", "VARIANT", true],
    ]);
    expect(catalog.routines.map((routine) => [routine.name, routine.kind, routine.signature])).toEqual([
      ["NET_PRICE", "function", "NUMBER, FLOAT"],
      ["RESTOCK", "procedure", "NUMBER, VARCHAR"],
    ]);
    expect(catalog.sequences).toEqual([{ name: "ORDER_SEQ" }]);
  });

  it("givenDatabasePath_whenDescribed_thenEmptyWithoutAStatement", async () => {
    const sent: string[] = [];

    const catalog = await snowflakeIntrospector(runner(SCHEMA, sent)).describe(["SHOP"]);

    expect(catalog.relations).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("givenColumnsAtShowLimit_whenDescribed_thenReadTableByTable", async () => {
    const sent: string[] = [];
    const full = Array.from({ length: SHOW_ROW_LIMIT }, () => column("ORDERS", "X", NUMBER));
    const rows = {
      ...SCHEMA,
      [`SHOW COLUMNS IN SCHEMA ${SCOPE}`]: full,
      [`SHOW COLUMNS IN TABLE ${SCOPE}."CUSTOMERS"`]: [column("CUSTOMERS", "ID", NUMBER)],
      [`SHOW COLUMNS IN TABLE ${SCOPE}."ORDERS"`]: [column("ORDERS", "ID", NUMBER)],
      [`SHOW COLUMNS IN TABLE ${SCOPE}."OPEN_ORDERS"`]: [],
      [`SHOW COLUMNS IN TABLE ${SCOPE}."DAILY_TOTALS"`]: [],
    };

    const catalog = await snowflakeIntrospector(runner(rows, sent)).describe(["SHOP", "PUBLIC"]);

    expect(sent.filter((sql) => sql.startsWith("SHOW COLUMNS IN TABLE"))).toHaveLength(4);
    expect(catalog.relations.find((relation) => relation.name === "ORDERS")?.columns).toHaveLength(1);
  });

  it("givenTableTypeJson_whenRead_thenSnowflakeTypeNames", () => {
    expect(columnType('{"type":"TIMESTAMP_NTZ","precision":0,"scale":9,"nullable":true}')).toEqual({
      type: "TIMESTAMP_NTZ(9)",
      nullable: true,
    });
    expect(columnType('{"type":"REAL","nullable":false}')).toEqual({ type: "FLOAT", nullable: false });
    expect(columnType("not json").type).toBe("not json");
  });

  it("givenProcedureWithDefault_whenRead_thenParameterHasDefault", () => {
    const routine = routineOf(
      { name: "RESTOCK", arguments: "RESTOCK(NUMBER, DEFAULT VARCHAR) RETURN VARCHAR" },
      "procedure",
    );

    expect(routine.parameters.map((parameter) => parameter.hasDefault)).toEqual([false, true]);
    expect(routine.returns).toBeNull();
  });

  it("givenViewName_whenDefinitionRead_thenTriesViewAfterTableIsNotFound", async () => {
    const notFound = Object.assign(new Error("does not exist or not authorized"), { code: "002003" });
    const sent: string[] = [];
    const run = (sql: string): Promise<readonly ShowRow[]> => {
      sent.push(sql);
      return sql.includes("'TABLE'")
        ? Promise.reject(notFound)
        : Promise.resolve([{ ddl: "create or replace view OPEN_ORDERS as select 1" }]);
    };

    const ddl = await snowflakeIntrospector(run).definition(["SHOP", "PUBLIC"], "OPEN_ORDERS");

    expect(ddl).toBe("create or replace view OPEN_ORDERS as select 1;");
    expect(sent[0]).toBe(`SELECT GET_DDL('TABLE', '"SHOP"."PUBLIC"."OPEN_ORDERS"') AS "ddl"`);
  });

  it("givenMissingObject_whenDefinitionRead_thenNotFound", async () => {
    const notFound = Object.assign(new Error("does not exist or not authorized"), { code: "002003" });

    await expect(
      snowflakeIntrospector(() => Promise.reject(notFound)).definition(["SHOP", "PUBLIC"], "GONE"),
    ).rejects.toBeInstanceOf(DefinitionNotFoundError);
  });
});
