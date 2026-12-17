# 182: CSV and TSV exports start with a byte order mark

Status: Accepted

## Decision

Export writes the UTF-8 byte order mark (EF BB BF) at the start of a CSV or TSV file. The setting
`data.exportByteOrderMark`, on by default, turns it off for every export; the renderer sends it
with `export.start`, and the engine keeps it on the job so a Retry writes the same bytes. JSON,
SQL Inserts, Markdown and DDL scripts never get the mark, XLSX has its own encoding, and Copy never
gets it: the mark belongs to files, not to text pasted into another program.

## Rationale

Exports are UTF-8 without a mark. Excel on Windows and macOS opens a CSV file without a mark in
the system's legacy code page, Windows-1252 in the west, so a TiDB plan's `├─IndexRangeScan_5`
opened as `â”œâ”€IndexRangeScan_5` and Vietnamese text lost its accents. The mark is the only signal
Excel reads when it opens a CSV file by double-click; there is no other way to tell it the file is
UTF-8. LibreOffice, Numbers, Google Sheets, Python's `csv` module with `utf-8-sig`, and TableCraft's
own import (which detects the mark) all read it.

Three shapes were weighed:

- Always on, no switch. Simplest, but some consumers read the mark as data: pandas with the default
  `utf-8` codec, `cut` and `awk`, and loaders that compare the first header name byte for byte see
  `\uFEFFid` instead of `id`. Those users would have no way out.
- A checkbox in Export Data. DataGrip's dialog has no such option, the choice is a property of the
  tools a user opens files with rather than of one export, and the person who hits the bug is the
  one who does not know what a byte order mark is, so it must be on without asking.
- A setting, on by default. Excel users get correct files without knowing why; a user whose
  pipeline trips on the mark turns it off once. Chosen.

## Consequences

- A CSV or TSV file is three bytes longer, and a script that read the first header name without a
  BOM-aware decoder must strip U+FEFF or the setting must be turned off.
- `export.start` takes an optional `byteOrderMark`; absent means no mark, so an older caller and
  the engine tests keep the bytes they wrote before.
- A per-export override in the dialog can be added later on top of the setting if users ask for it.
