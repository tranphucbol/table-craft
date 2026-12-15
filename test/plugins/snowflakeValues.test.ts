import { describe, expect, it } from "vitest";
import { columnReader, trimmedFraction, type ColumnShape } from "@table-craft/plugin-snowflake/values";

function shape(type: string, precision = 0, scale = 0): ColumnShape {
  return { getName: () => "VALUE", getType: () => type, getPrecision: () => precision, getScale: () => scale };
}

describe("Snowflake values", () => {
  it("givenNumberWithoutScale_whenRead_thenIntegerAndBigIntPastSafeRange", () => {
    const reader = columnReader(shape("fixed", 38, 0));

    expect(reader.column).toEqual({ name: "VALUE", type: "NUMBER(38,0)", typeClass: "integer" });
    expect(reader.read("42", false)).toBe(42);
    expect(reader.read("99999999999999999999", false)).toEqual({ kind: "bigint", value: "99999999999999999999" });
  });

  it("givenNumberWithScale_whenRead_thenDecimalTextKeepsEveryDigit", () => {
    const reader = columnReader(shape("fixed", 12, 2));

    expect(reader.column.typeClass).toBe("decimal");
    expect(reader.read("1234567890.10", false)).toBe("1234567890.10");
  });

  it("givenVariantObjectAndArray_whenRead_thenJsonText", () => {
    for (const type of ["variant", "object", "array"]) {
      const reader = columnReader(shape(type));

      expect(reader.column.typeClass).toBe("json");
      expect(reader.read('{"carrier":"DHL"}', false)).toEqual({ kind: "json", text: '{"carrier":"DHL"}' });
    }
  });

  it("givenBinaryAsHex_whenRead_thenBytes", () => {
    const value = columnReader(shape("binary")).read("CAFE", true);

    expect(value).toMatchObject({ kind: "bytes", length: 2 });
  });

  it("givenTimestampWithNanoseconds_whenRead_thenTrailingZerosTrimmed", () => {
    const reader = columnReader(shape("timestamp_ntz"));

    expect(reader.column).toMatchObject({ type: "TIMESTAMP_NTZ", typeClass: "temporal" });
    expect(reader.read("2024-05-01 10:00:00.120000000", false)).toBe("2024-05-01 10:00:00.12");
    expect(trimmedFraction("2024-05-01 10:00:00.000000000 +02:00")).toBe("2024-05-01 10:00:00 +02:00");
  });

  it("givenBooleanFloatAndNull_whenRead_thenWireValues", () => {
    expect(columnReader(shape("boolean")).read(true, false)).toBe(true);
    expect(columnReader(shape("real")).read(1.5, false)).toBe(1.5);
    expect(columnReader(shape("text")).read(null, false)).toBeNull();
  });
});
