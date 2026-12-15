import { functionSpecs, SQL_FUNCTIONS, type FunctionSpec } from "@table-craft/plugin-api/sql";

/** The shared functions plus the Snowflake ones a console reaches for most, in our own words. */
const OWN_FUNCTIONS: readonly FunctionSpec[] = [
  ...functionSpecs("json", [
    ["PARSE_JSON", "text -> variant", "Parses JSON text into a VARIANT."],
    ["TRY_PARSE_JSON", "text -> variant", "Parses JSON text into a VARIANT, or NULL when it is not JSON."],
    ["OBJECT_CONSTRUCT", "key, value... -> object", "Builds an OBJECT from key and value pairs."],
    ["ARRAY_CONSTRUCT", "value... -> array", "Builds an ARRAY from its arguments."],
    ["ARRAY_SIZE", "array -> integer", "The number of elements in an ARRAY."],
    ["ARRAY_CONTAINS", "value, array -> boolean", "Whether the ARRAY holds the value."],
    ["GET_PATH", "variant, path -> variant", "The element at a path such as 'customer.address[0]'."],
    ["FLATTEN", "input, path?, outer? -> table", "One row per element of an ARRAY or OBJECT."],
    ["TYPEOF", "variant -> text", "The type of the value a VARIANT holds."],
    ["TO_VARIANT", "value -> variant", "Wraps any value in a VARIANT."],
  ]),
  ...functionSpecs("aggregate", [
    ["ARRAY_AGG", "expr -> array", "Collects the group's values into an ARRAY."],
    ["OBJECT_AGG", "key, value -> object", "Collects the group's pairs into an OBJECT."],
    ["LISTAGG", "expr, delimiter? -> text", "Joins the group's values into one string."],
    ["APPROX_COUNT_DISTINCT", "expr -> integer", "An estimate of the number of distinct values."],
    ["MEDIAN", "expr -> number", "The middle value of the group."],
  ]),
  ...functionSpecs("datetime", [
    ["DATEADD", "part, amount, date -> timestamp", "Adds an amount of a date part, such as day or month."],
    ["DATEDIFF", "part, start, end -> integer", "The number of date-part boundaries between two dates."],
    ["DATE_TRUNC", "part, date -> timestamp", "Truncates a date to the start of a part, such as month."],
    ["TO_DATE", "value, format? -> date", "Converts text or a timestamp to a DATE."],
    ["TO_TIMESTAMP", "value, format? -> timestamp", "Converts text or a number to a TIMESTAMP."],
    ["CONVERT_TIMEZONE", "source_tz?, target_tz, timestamp -> timestamp", "Converts a timestamp to another time zone."],
    ["SYSDATE", "-> timestamp_ntz", "The current timestamp in UTC."],
  ]),
  ...functionSpecs("string", [
    ["TO_VARCHAR", "value, format? -> text", "Converts a value to text, optionally with a format."],
    ["SPLIT", "text, separator -> array", "Splits text into an ARRAY."],
    ["SPLIT_PART", "text, separator, part -> text", "The part of the text at a position after splitting it."],
    [
      "REGEXP_SUBSTR",
      "text, pattern, position?, occurrence? -> text",
      "The part of the text a regular expression matches.",
    ],
    ["UUID_STRING", "-> text", "A random UUID."],
    ["SHA2", "text, bits? -> text", "The SHA-2 hash of the text, in hex."],
  ]),
  ...functionSpecs("control", [
    ["IFF", "condition, then, else -> value", "Then when the condition holds, else otherwise."],
    ["NVL", "value, fallback -> value", "The value, or the fallback when it is NULL."],
    ["ZEROIFNULL", "number -> number", "The number, or 0 when it is NULL."],
    ["TRY_CAST", "value AS type -> value", "Casts the value, or NULL when it cannot."],
  ]),
  ...functionSpecs("information", [
    ["CURRENT_WAREHOUSE", "-> text", "The warehouse this session uses."],
    ["CURRENT_ROLE", "-> text", "The primary role of this session."],
    ["CURRENT_DATABASE", "-> text", "The database unqualified names resolve in."],
    ["CURRENT_SCHEMA", "-> text", "The schema unqualified names resolve in."],
    ["CURRENT_ACCOUNT", "-> text", "The account locator of this session."],
    ["LAST_QUERY_ID", "num? -> text", "The query ID of an earlier statement of this session."],
    ["GET_DDL", "kind, name -> text", "The DDL that recreates an object."],
  ]),
  ...functionSpecs("server", [
    ["SYSTEM$WAIT", "amount, unit? -> text", "Waits the given time, in seconds unless a unit is named."],
  ]),
];

export const SNOWFLAKE_FUNCTIONS: readonly FunctionSpec[] = [
  ...OWN_FUNCTIONS,
  ...SQL_FUNCTIONS.filter((shared) => !OWN_FUNCTIONS.some((own) => own.name === shared.name)),
];
