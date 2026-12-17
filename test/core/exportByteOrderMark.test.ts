import { BYTE_ORDER_MARK, exportEncoder, extract, type ExportFormat } from "@table-craft/core";
import type { Column, Row } from "@table-craft/plugin-api";
import { describe, expect, it } from "vitest";

const COLUMNS: readonly Column[] = [
  { name: "id", type: "text" },
  { name: "note", type: "text" },
];
const ROW: Row = ["└─TableRowIDScan_6(Probe)", "Thanh toán"];
const UTF8_MARK = [0xef, 0xbb, 0xbf];

function written(format: ExportFormat, byteOrderMark?: boolean): string {
  const encoder = exportEncoder(format, COLUMNS, byteOrderMark === undefined ? {} : { byteOrderMark });
  return [encoder.start(), encoder.row(ROW, 0), encoder.end(1)]
    .map((chunk) => (typeof chunk === "string" ? chunk : new TextDecoder().decode(chunk)))
    .join("");
}

describe("export byte order mark", () => {
  it("givenByteOrderMark_whenCsvEncoded_thenFileOpensWithUtf8MarkThenHeader", () => {
    const text = written("csv", true);

    expect([...new TextEncoder().encode(text).subarray(0, UTF8_MARK.length)]).toEqual(UTF8_MARK);
    expect(text).toBe(`${BYTE_ORDER_MARK}id,note\n└─TableRowIDScan_6(Probe),Thanh toán\n`);
  });

  it("givenByteOrderMark_whenTsvEncoded_thenMarkOnlyOnce", () => {
    const text = written("tsv", true);

    expect(text.startsWith(BYTE_ORDER_MARK)).toBe(true);
    expect(text.split(BYTE_ORDER_MARK)).toHaveLength(2);
  });

  it.each<ExportFormat>(["json", "markdown"])("givenByteOrderMark_when%sEncoded_thenNoMark", (format) => {
    expect(written(format, true).startsWith(BYTE_ORDER_MARK)).toBe(false);
  });

  it("givenNoOption_whenCsvEncoded_thenNoMark", () => {
    expect(written("csv").startsWith("id,note")).toBe(true);
  });

  it("givenCsvCopy_whenExtracted_thenNoMark", () => {
    expect(extract("csv", COLUMNS, [ROW])).toBe("id,note\n└─TableRowIDScan_6(Probe),Thanh toán\n");
  });
});
