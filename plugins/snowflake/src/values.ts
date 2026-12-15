import { toBytesValue, toWireInteger, type Column, type TypeClass, type WireValue } from "@table-craft/plugin-api";
import type { DataType } from "snowflake-sdk";

/** The driver's `Column.getType()` names, from `snowflake-sdk`'s `data_types.js`. */
export const SNOWFLAKE_TYPES = {
  text: "text",
  binary: "binary",
  boolean: "boolean",
  fixed: "fixed",
  real: "real",
  date: "date",
  time: "time",
  timestampLtz: "timestamp_ltz",
  timestampNtz: "timestamp_ntz",
  timestampTz: "timestamp_tz",
  variant: "variant",
  object: "object",
  array: "array",
  map: "map",
  geography: "geography",
  geometry: "geometry",
  vector: "vector",
} as const;

/**
 * Numbers, dates and semi-structured values arrive as the text Snowflake prints: exact for
 * `NUMBER(38,0)` and decimals, in the session's output formats for dates, and JSON for VARIANT.
 */
export const FETCH_AS_STRING: DataType[] = ["Number", "Date", "JSON"];

/** The session formats `connect` sets, so dates print the same for every user's account defaults. */
export const OUTPUT_FORMATS: Readonly<Record<string, string>> = {
  DATE_OUTPUT_FORMAT: "YYYY-MM-DD",
  TIME_OUTPUT_FORMAT: "HH24:MI:SS.FF9",
  TIMESTAMP_NTZ_OUTPUT_FORMAT: "YYYY-MM-DD HH24:MI:SS.FF9",
  TIMESTAMP_LTZ_OUTPUT_FORMAT: "YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM",
  TIMESTAMP_TZ_OUTPUT_FORMAT: "YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM",
  BINARY_OUTPUT_FORMAT: "HEX",
  GEOGRAPHY_OUTPUT_FORMAT: "GeoJSON",
  GEOMETRY_OUTPUT_FORMAT: "GeoJSON",
};

/** `FF9` always prints nine digits; the zeros past the last significant one say nothing. */
const TRAILING_FRACTION = /(\d{2}:\d{2}:\d{2})(?:\.(\d*?))0*(?=\s|$)/u;
const SHOWN_NAMES: Readonly<Record<string, string>> = {
  text: "VARCHAR",
  real: "FLOAT",
  timestamp_ltz: "TIMESTAMP_LTZ",
  timestamp_ntz: "TIMESTAMP_NTZ",
  timestamp_tz: "TIMESTAMP_TZ",
};

const TYPE_CLASSES: Readonly<Record<string, TypeClass>> = {
  text: "text",
  binary: "bytes",
  boolean: "boolean",
  real: "float",
  date: "temporal",
  time: "temporal",
  timestamp_ltz: "temporal",
  timestamp_ntz: "temporal",
  timestamp_tz: "temporal",
  variant: "json",
  object: "json",
  array: "json",
  map: "json",
  geography: "json",
  geometry: "json",
  vector: "json",
};

/** What a result column needs from the driver's `Column`. */
export interface ColumnShape {
  getName(): string;
  getType(): string;
  getScale(): number;
  getPrecision(): number;
}

/** How a column's values cross the wire, decided once per result. */
export interface ColumnReader {
  readonly column: Column;
  readonly read: (value: unknown, fullBytes: boolean) => WireValue;
}

/** The type as Snowflake's own `DESCRIBE` writes it, such as `NUMBER(38,0)`. */
export function typeName(shape: ColumnShape): string {
  const type = shape.getType();
  if (type === SNOWFLAKE_TYPES.fixed) return `NUMBER(${String(shape.getPrecision())},${String(shape.getScale())})`;
  return SHOWN_NAMES[type] ?? type.toUpperCase();
}

export function typeClassOf(shape: ColumnShape): TypeClass {
  if (shape.getType() === SNOWFLAKE_TYPES.fixed) return shape.getScale() === 0 ? "integer" : "decimal";
  return TYPE_CLASSES[shape.getType()] ?? "text";
}

export function trimmedFraction(text: string): string {
  return text.replace(TRAILING_FRACTION, (_, time: string, digits: string) =>
    digits === "" ? time : `${time}.${digits}`,
  );
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value : JSON.stringify(value);
}

function jsonOf(value: unknown): WireValue {
  return { kind: "json", text: textOf(value) };
}

function integerOf(value: unknown): WireValue {
  const text = String(value);
  try {
    return toWireInteger(text);
  } catch {
    return text;
  }
}

function floatOf(value: unknown): WireValue {
  const number = Number(value);
  return Number.isFinite(number) ? number : String(value);
}

function bytesOf(value: unknown, fullBytes: boolean): WireValue {
  if (value instanceof Uint8Array) return toBytesValue(value, { fullBytes });
  return typeof value === "string" ? toBytesValue(Buffer.from(value, "hex"), { fullBytes }) : textOf(value);
}

function readerFor(shape: ColumnShape): ColumnReader["read"] {
  const type = shape.getType();
  const typeClass = typeClassOf(shape);
  if (typeClass === "integer") return integerOf;
  if (typeClass === "decimal") return (value) => String(value);
  if (typeClass === "float") return floatOf;
  if (typeClass === "bytes") return bytesOf;
  if (typeClass === "json") return jsonOf;
  if (typeClass === "temporal") return (value) => trimmedFraction(String(value));
  if (type === SNOWFLAKE_TYPES.boolean)
    return (value) => (typeof value === "boolean" ? value : String(value) === "true");
  return textOf;
}

/** The column the grid shows and how to read its cells; null cells stay null. */
export function columnReader(shape: ColumnShape): ColumnReader {
  const read = readerFor(shape);
  return {
    column: { name: shape.getName(), type: typeName(shape), typeClass: typeClassOf(shape) },
    read: (value, fullBytes) => (value === null || value === undefined ? null : read(value, fullBytes)),
  };
}
