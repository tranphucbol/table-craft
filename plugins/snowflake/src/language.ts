import { PluginError, type NamespaceSwitch, type PluginLanguage, type StatementClass } from "@table-craft/plugin-api";
import {
  classifyTokens,
  defaultValuesInsert,
  quoteIdentifierWith,
  SQL_KEYWORDS,
  sqlCompleter,
  sqlExplainable,
  sqlFormatter,
  sqlGenerator,
  sqlInspector,
  sqlLiteral,
  sqlParameters,
  sqlRowLimiter,
  sqlSplitter,
  sqlStatementStream,
  type CompleterOptions,
  type ParameterOptions,
  type SqlDialectOptions,
  type SqlLiteralOptions,
} from "@table-craft/plugin-api/sql";
import { EXPLAIN_VERBS } from "./explain.js";
import { SNOWFLAKE_FUNCTIONS } from "./functions.js";

export const CAPABILITIES = [
  "sql",
  "cancel",
  "schemaTree",
  "transactions",
  "ddl",
  "explain",
  "currentNamespace",
  "keepAlive",
  "serverTimeout",
  "rowLimit",
  "sessionContext",
] as const;

export type SnowflakeCapability = (typeof CAPABILITIES)[number];

/** Snowflake quotes bodies of procedures and functions with `$$`, never with a tag. */
export const DIALECT: SqlDialectOptions = { dollarQuotes: true };

/** Only `?`: a `:name` placeholder would read `SHIPPING:carrier`, a VARIANT path, as a parameter. */
const PARAMETERS: ParameterOptions = { dialect: DIALECT, styles: ["positional"], native: "positional" };

const LITERALS: SqlLiteralOptions = { backslashEscapes: true, bytes: (hex) => `TO_BINARY('${hex}', 'HEX')` };

export const quoteIdentifier = quoteIdentifierWith('"');

/** Snowflake stores an unquoted name upper case, so only an upper-case name may go unquoted. */
export const PLAIN_IDENTIFIER = /^[A-Z_][A-Z0-9_$]*$/;

/** Snowflake's reserved words, from its "Reserved & limited keywords" page; they need quotes as names. */
export const RESERVED_WORDS: ReadonlySet<string> = new Set([
  "ACCOUNT",
  "ALL",
  "ALTER",
  "AND",
  "ANY",
  "AS",
  "BETWEEN",
  "BY",
  "CASE",
  "CAST",
  "CHECK",
  "COLUMN",
  "CONNECT",
  "CONNECTION",
  "CONSTRAINT",
  "CREATE",
  "CROSS",
  "CURRENT",
  "CURRENT_DATE",
  "CURRENT_TIME",
  "CURRENT_TIMESTAMP",
  "CURRENT_USER",
  "DATABASE",
  "DELETE",
  "DISTINCT",
  "DROP",
  "ELSE",
  "EXISTS",
  "FALSE",
  "FOLLOWING",
  "FOR",
  "FROM",
  "FULL",
  "GRANT",
  "GROUP",
  "GSCLUSTER",
  "HAVING",
  "ILIKE",
  "IN",
  "INCREMENT",
  "INNER",
  "INSERT",
  "INTERSECT",
  "INTO",
  "IS",
  "ISSUE",
  "JOIN",
  "LATERAL",
  "LEFT",
  "LIKE",
  "LOCALTIME",
  "LOCALTIMESTAMP",
  "MINUS",
  "NATURAL",
  "NOT",
  "NULL",
  "OF",
  "ON",
  "OR",
  "ORDER",
  "ORGANIZATION",
  "QUALIFY",
  "REGEXP",
  "REVOKE",
  "RIGHT",
  "RLIKE",
  "ROW",
  "ROWS",
  "SAMPLE",
  "SCHEMA",
  "SELECT",
  "SET",
  "SOME",
  "START",
  "TABLE",
  "TABLESAMPLE",
  "THEN",
  "TO",
  "TRIGGER",
  "TRUE",
  "TRY_CAST",
  "UNION",
  "UNIQUE",
  "UPDATE",
  "USING",
  "VALUES",
  "VIEW",
  "WHEN",
  "WHENEVER",
  "WHERE",
  "WITH",
]);

const KEYWORDS: readonly string[] = [
  ...new Set([
    ...SQL_KEYWORDS,
    ...RESERVED_WORDS,
    "CLONE",
    "COPY",
    "DESCRIBE",
    "EXECUTE",
    "IMMEDIATE",
    "MATCH_RECOGNIZE",
    "MERGE",
    "PIVOT",
    "ROLE",
    "SHOW",
    "STAGE",
    "UNDROP",
    "UNPIVOT",
    "USE",
    "VARIANT",
    "WAREHOUSE",
  ]),
];

const NULL_LITERAL = "NULL";
const WORD = /[A-Za-z_][A-Za-z0-9_$]*/g;
const LEADING_COMMENTS = /^(?:\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)*/;
/** `USE WAREHOUSE` and `USE SECONDARY ROLES` leave the current database and schema where they were. */
const USE_KEEPING_NAMESPACE = new Set(["WAREHOUSE", "SECONDARY"]);
/** What the console's role and warehouse pickers show. */
const USE_SETTING_CONTEXT = new Set(["ROLE", "WAREHOUSE", "SECONDARY"]);

function leadingWords(sql: string, count: number): string[] {
  const body = sql.replace(LEADING_COMMENTS, "");
  return (body.slice(0, 200).match(WORD) ?? []).slice(0, count).map((word) => word.toUpperCase());
}

/**
 * The shared classifier, plus Snowflake's `USE`: `USE db`, `USE DATABASE`, `USE SCHEMA` and
 * `USE ROLE` move what unqualified names resolve against, which `USE WAREHOUSE` does not;
 * `USE ROLE` and `USE WAREHOUSE` change what the console's pickers show.
 */
export function classify(sql: string): StatementClass {
  const base = classifyTokens(sql, DIALECT);
  const [first, second = ""] = leadingWords(sql, 2);
  if (first !== "USE") return base;
  return {
    ...base,
    kind: "other",
    destructive: null,
    setsNamespace: !USE_KEEPING_NAMESPACE.has(second),
    setsContext: USE_SETTING_CONTEXT.has(second),
  };
}

/** `USE SCHEMA "DB"."SCHEMA"`: a schema's path is its database and its name. */
export const NAMESPACE_SWITCH: NamespaceSwitch = {
  targets: "schema",
  transactional: false,
  statement(path) {
    const [database, schema] = path;
    if (path.length !== 2 || database === undefined || schema === undefined) {
      throw new PluginError(
        "statementFailed",
        "Pick a schema to switch to; Snowflake switches to a database's schema.",
      );
    }
    return `USE SCHEMA ${quoteIdentifier(database)}.${quoteIdentifier(schema)}`;
  },
};

export const explainCheck = sqlExplainable({
  dialect: DIALECT,
  name: "Snowflake",
  verbs: EXPLAIN_VERBS,
  analyzeVerbs: [],
});

const COMPLETER: CompleterOptions = {
  dialect: DIALECT,
  identifierFolding: "upper",
  plainIdentifier: PLAIN_IDENTIFIER,
  quoteIdentifier,
  keywords: KEYWORDS,
  functions: SNOWFLAKE_FUNCTIONS,
};

/** Snowflake's `UPDATE` takes no `DEFAULT`, so a column gets its default expression back, or NULL. */
function updateDefault(defaultExpression: string | null): string {
  return defaultExpression ?? NULL_LITERAL;
}

export const language: PluginLanguage<SnowflakeCapability> = {
  split: sqlSplitter(DIALECT),
  splitStream: sqlStatementStream(DIALECT),
  classify,
  quoteIdentifier,
  literal: (value) => sqlLiteral(value, LITERALS),
  emptyInsert: defaultValuesInsert,
  updateDefault,
  ...sqlCompleter(COMPLETER),
  ...sqlInspector({ ...COMPLETER, reservedWords: RESERVED_WORDS }),
  ...sqlGenerator({
    quoteIdentifier,
    updateDefault,
    plainIdentifier: PLAIN_IDENTIFIER,
    keywords: KEYWORDS,
  }),
  ...sqlFormatter({ dialect: "snowflake", lexer: DIALECT, parameters: PARAMETERS.styles }),
  ...sqlParameters(PARAMETERS),
  services: {
    explain: explainCheck,
    currentNamespace: NAMESPACE_SWITCH,
    rowLimit: sqlRowLimiter(DIALECT, "limit"),
  },
};
