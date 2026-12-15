import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { explainStatement, readPlan } from "@table-craft/plugin-snowflake/explain";

const JOIN = "SELECT Z1.ID, Z2.ID FROM Z1 JOIN Z2 ON Z2.ID = Z1.ID";

function fixture(name: string): string {
  return readFileSync(new URL(`../support/plans/${name}`, import.meta.url), "utf8").trimEnd();
}

describe("Snowflake EXPLAIN", () => {
  it("givenStatement_whenWrapped_thenExplainUsingJson", () => {
    expect(explainStatement(JOIN)).toBe(`EXPLAIN USING JSON ${JOIN}`);
  });

  it("givenJoinPlan_whenRead_thenTreeByParentWithPartitions", () => {
    const plan = readPlan(fixture("snowflake-explain.json"), JOIN);

    expect(plan.analyzed).toBe(false);
    expect(plan.roots.map((node) => node.operation)).toEqual(["Result"]);
    const join = plan.roots[0]?.children[0];
    expect(join?.operation).toBe("InnerJoin");
    expect(join?.children.map((node) => node.operation)).toEqual(["TableScan", "Filter"]);
    expect(join?.children[0]).toMatchObject({
      target: "TESTDB.TEMPORARY_DOC_TEST.Z1 Z1",
      detail: "1 of 1 partitions",
    });
    expect(join?.children[1]?.children[0]?.target).toBe("TESTDB.TEMPORARY_DOC_TEST.Z2 Z2");
    expect(plan.summary).toContainEqual({ name: "Partitions Total", value: "2" });
  });

  it("givenTwoSteps_whenRead_thenOneRootPerStep", () => {
    const raw = JSON.stringify({
      Operations: [[{ id: 0, operation: "Result" }], [{ id: 0, operation: "Result" }]],
    });

    expect(readPlan(raw, JOIN).roots.map((node) => node.operation)).toEqual(["Step 1", "Step 2"]);
  });
});
