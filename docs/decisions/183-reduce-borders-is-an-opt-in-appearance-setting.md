# 183: Reduce borders is an opt-in appearance setting

Status: Accepted

## Decision

`appearance.reduceBorders`, off by default, drops most lines inside an island. When it is on and the
theme is not High contrast (`contrast: "aaa"`), the renderer sets `data-reduce-borders` on the root
element and components opt in through the Tailwind variant `reduced:` declared in `app.css`. Under
it:

- inside an island, `panel` maps to `chrome`, half way between `canvas` and the frame (`app.css`),
  instead of to `canvas`: tab strips, toolbars and the grid's row-number gutter step off the editor
  and the grid body, which stay `canvas`. The editor's line-number gutter moves to `canvas` and
  keeps its line, faded to `border` mixed 45 % into `canvas`;
- tab strips (editor and results) trade their full-height dividers for short centred ones, hidden
  beside the selected and hovered tab, and lose their edge-to-edge underline, and the result
  strip its bottom line; the editor strip keeps its line above the console toolbar. Every
  tab becomes a rounded shape inset by transparent borders (`ui/reduced.ts`), and the selected one
  fills with `selection` inside a rounded `accent` outline, as JetBrains Islands draws it. A tab a data source colour tints keeps its underline, its only active mark;
- console and table editor toolbars lose their bottom line; their short group dividers stay;
- in islands, the gap between islands, and beside the stripe buttons, drops from the density's
  island gap to 2 px, so the islands sit closer together and to the window edge;
- an inner resize handle becomes a 6 px band of the chrome tone with a short grip centred in it,
  `ink` on hover and `accent` on focus and drag;
- an island's edge, drawn in `canvas` only to vanish, goes transparent, since the chrome band would
  show it as a dark outline; an edge a low-contrast frame needs stays;
- tree rows in the Database and Services tool windows draw their hover and selection as a rounded
  shape inset from the pane's sides;
- the result grid header takes the row colour; the grid keeps every line (toolbar, header, column,
  row-number gutter and last row), since a dense table reads by them;
- the AI badge becomes a tinted chip with no outline.

The data source tint frame, focus rings, alert and banner edges, and the Striped rows setting are
untouched.

## Rationale

Every boundary in the window drew a line on top of a tone step: islands, tab strips, toolbars,
splits and grid cells, so the screen read as a mesh of rules. JetBrains Islands, VS Code, Zed and
Linear separate surfaces by one mechanism per boundary, a tone step or spacing, and keep lines for
dense data. A line-free look changes what people have learned to scan, though, and DataGrip users
expect the grid lines, so it is a choice rather than a new default.

A variant on a root attribute keeps each override next to the class it overrides, adds no props to
the components, and leaves the default classes exactly as they were. The first cut only took lines away, and with the island's bars on `canvas` the editor, its
results and their toolbars ran into one flat surface: `chrome` puts back one tone step per
boundary. It sits half way to the frame so an island's top bar still stands out from the frame.
Zeroing the `border` token
instead would have removed every line at once, including the ones that carry meaning (focus,
alerts, the grid header rule, the tint frame). High contrast keeps every border because there the
lines are the separation, not a decoration on top of it.

## Consequences

- A new line inside an island should say whether it survives `reduced:`; most toolbar and strip
  lines should add `reduced:border-*-transparent`.
- The Settings dialog disables the checkbox under High contrast rather than hiding it.
- Smoke tests that read border widths run with the default, so they keep passing;
  `test/e2e/reduceBorders.smoke.test.ts` covers the reduced look on Dark and Light and its absence
  under High contrast.
