import { describe, expect, it } from "vitest";
import plugin from "@table-craft/plugin-snowflake";
import { classify, NAMESPACE_SWITCH } from "@table-craft/plugin-snowflake/language";

const { language } = plugin;

const FORMAT = {
  style: "standard",
  keywordCase: "upper",
  indentWidth: 2,
  linesBetweenStatements: 1,
  alignAliases: false,
} as const;

describe("Snowflake language", () => {
  it("givenProcedureWithDollarBody_whenSplit_thenOneStatementPerSemicolonOutsideBody", () => {
    const script = [
      "CREATE OR REPLACE PROCEDURE PUBLIC.RESTOCK(N NUMBER) RETURNS NUMBER LANGUAGE SQL AS $$",
      "BEGIN",
      "  UPDATE PRODUCTS SET STOCK = STOCK + :N;",
      "  RETURN N;",
      "END;",
      "$$;",
      "CALL PUBLIC.RESTOCK(5);",
    ].join("\n");
    const spans = language.split(script);
    expect(spans).toHaveLength(2);
    expect(spans[1]?.sql).toBe("CALL PUBLIC.RESTOCK(5)");
  });

  it("givenUseStatements_whenClassified_thenNamespaceAndContextFlags", () => {
    expect(classify("USE SCHEMA SHOP.PUBLIC")).toMatchObject({
      kind: "other",
      setsNamespace: true,
      setsContext: false,
    });
    expect(classify("use role ANALYST")).toMatchObject({ setsNamespace: true, setsContext: true });
    expect(classify("USE WAREHOUSE LOAD_WH")).toMatchObject({ setsNamespace: false, setsContext: true });
    expect(classify("-- pick\nUSE SECONDARY ROLES ALL")).toMatchObject({ setsNamespace: false, setsContext: true });
    expect(classify("SELECT 1").setsContext).toBeUndefined();
  });

  it("givenSchemaPath_whenSwitchStatement_thenUseSchemaQuoted", () => {
    expect(NAMESPACE_SWITCH.statement(["SHOP", "Raw data"])).toBe('USE SCHEMA "SHOP"."Raw data"');
    expect(() => NAMESPACE_SWITCH.statement(["SHOP"])).toThrow(/Pick a schema/u);
  });

  it("givenNames_whenQuoted_thenOnlyUpperCasePlainNamesStayBare", () => {
    expect(language.quoteIdentifier('order "items"')).toBe('"order ""items"""');
  });

  it("givenSelect_whenLimited_thenLimitAppended", () => {
    expect(language.services.rowLimit.limit("SELECT * FROM ORDERS", 500)?.sql).toBe("SELECT * FROM ORDERS LIMIT 500");
  });

  it("givenStatements_whenExplainable_thenReadsAndWritesButNotDdl", () => {
    expect(language.services.explain.explainable("SELECT 1", { analyze: false }).ok).toBe(true);
    expect(
      language.services.explain.explainable("MERGE INTO T USING S ON T.ID = S.ID WHEN MATCHED THEN DELETE", {
        analyze: false,
      }).ok,
    ).toBe(true);
    expect(language.services.explain.explainable("DROP TABLE T", { analyze: false }).ok).toBe(false);
  });

  it("givenEmptyDefault_whenUpdateDefault_thenNullBecauseUpdateTakesNoDefault", () => {
    expect(language.updateDefault?.(null)).toBe("NULL");
    expect(language.updateDefault?.("CURRENT_TIMESTAMP()")).toBe("CURRENT_TIMESTAMP()");
  });

  it("givenVariantPath_whenParametersRead_thenOnlyTheQuestionMark", () => {
    const found = language.parameters?.("SELECT SHIPPING:carrier FROM ORDERS WHERE ID = ?") ?? [];

    expect(found.map((parameter) => parameter.style)).toEqual(["positional"]);
  });

  it("givenVariantPath_whenFormatted_thenColonsKept", () => {
    const formatted = language.format?.("select shipping:carrier::string from orders", FORMAT);
    expect(formatted).toMatch(/SHIPPING:CARRIER::STRING|shipping:carrier::string/iu);
  });
});
