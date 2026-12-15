import type { ExplainedPlan, PlanNode, PlanProperty } from "@table-craft/plugin-api";
import { CREATE_TABLE_AS } from "@table-craft/plugin-api/sql";

/** What Snowflake's `EXPLAIN` compiles; it plans without running and without a warehouse. */
export const EXPLAIN_VERBS = ["SELECT", "WITH", "INSERT", "UPDATE", "DELETE", "MERGE", CREATE_TABLE_AS];

export function explainStatement(sql: string): string {
  return `EXPLAIN USING JSON ${sql}`;
}

type JsonObject = Readonly<Record<string, unknown>>;

/** The facts of one operation that have a place of their own in a plan node. */
const PLACED_KEYS = new Set(["id", "parent", "operation", "objects", "alias"]);
const PARTITIONS_ASSIGNED = "partitionsAssigned";
const PARTITIONS_TOTAL = "partitionsTotal";
const BYTES_ASSIGNED = "bytesAssigned";
const PROPERTY_NAMES: Readonly<Record<string, string>> = {
  expressions: "Expressions",
  [PARTITIONS_ASSIGNED]: "Partitions Assigned",
  [PARTITIONS_TOTAL]: "Partitions Total",
  [BYTES_ASSIGNED]: "Bytes Assigned",
};
/** `Operations` holds one list per query step; a multi-step plan shows each as a root under this. */
const STEP_OPERATION = "Step";

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  if (Array.isArray(value)) return value.map(text).join(", ");
  return typeof value === "string" ? value : JSON.stringify(value);
}

function numberOr(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function partitionsDetail(operation: JsonObject): string | null {
  const assigned = numberOr(operation[PARTITIONS_ASSIGNED]);
  const total = numberOr(operation[PARTITIONS_TOTAL]);
  if (assigned === null || total === null) return null;
  return `${String(assigned)} of ${String(total)} partitions`;
}

function propertiesOf(operation: JsonObject): PlanProperty[] {
  return Object.entries(operation)
    .filter(([key]) => !PLACED_KEYS.has(key))
    .map(([key, value]) => ({ name: PROPERTY_NAMES[key] ?? key, value: text(value) }));
}

function targetOf(operation: JsonObject): string | null {
  const objects = operation.objects;
  if (!Array.isArray(objects) || objects.length === 0) return null;
  const alias = typeof operation.alias === "string" ? ` ${operation.alias}` : "";
  return `${text(objects)}${alias}`;
}

/** One query step's operations, linked by `parent`, as the trees whose roots have none. */
function stepTrees(operations: readonly JsonObject[]): PlanNode[] {
  const children = new Map<unknown, JsonObject[]>();
  for (const operation of operations) {
    const siblings = children.get(operation.parent) ?? [];
    siblings.push(operation);
    children.set(operation.parent, siblings);
  }
  const build = (operation: JsonObject): PlanNode => ({
    operation: text(operation.operation ?? ""),
    target: targetOf(operation),
    detail: partitionsDetail(operation),
    estimatedRows: null,
    estimatedCost: null,
    actualRows: null,
    actualTimeMs: null,
    loops: null,
    properties: propertiesOf(operation),
    children: (children.get(operation.id) ?? []).map(build),
  });
  return (children.get(undefined) ?? []).map(build);
}

function summaryOf(stats: unknown): PlanProperty[] {
  if (!isObject(stats)) return [];
  return Object.entries(stats).map(([key, value]) => ({ name: PROPERTY_NAMES[key] ?? key, value: text(value) }));
}

/**
 * Reads `EXPLAIN USING JSON`: one row whose only cell is `{ GlobalStats, Operations }`, where
 * `Operations` lists each query step's operations with an `id` and the `parent` that consumes them.
 */
export function readPlan(raw: string, statement: string): ExplainedPlan {
  const parsed: unknown = raw === "" ? {} : JSON.parse(raw);
  const plan = isObject(parsed) ? parsed : {};
  const steps = Array.isArray(plan.Operations) ? plan.Operations : [];
  const trees = steps.map((step) => stepTrees(Array.isArray(step) ? step.filter(isObject) : []));
  const roots =
    trees.length === 1
      ? (trees[0] ?? [])
      : trees.map((children, index) => ({
          operation: `${STEP_OPERATION} ${String(index + 1)}`,
          target: null,
          detail: null,
          estimatedRows: null,
          estimatedCost: null,
          actualRows: null,
          actualTimeMs: null,
          loops: null,
          properties: [],
          children,
        }));
  return { statement, analyzed: false, roots, summary: summaryOf(plan.GlobalStats), raw };
}
