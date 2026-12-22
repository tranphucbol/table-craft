# 185: Ported themes aim past the contrast floor

Status: Accepted. Amends 064.

## Decision

The theme generator (decision 064) no longer stops a ported theme's colours at the audit's floor.
It solves them toward the targets Preman's generator uses (`crates/preman-appearance/src/generate.rs`):

- **A surface ladder.** `canvas`, `panel`, `raised` are respaced from the palette's background,
  muted, elevated and subtle surfaces so each rung is at least 1.06 times the one below in WCAG
  contrast, squeezed back when the top would leave no room for 10.8:1 ink. `raised`, the hover and
  raised surface, is the subtle rung, one above elevated.
- **Ink at 10.8:1, muted ink at 6.7:1.** `ink` moves from the palette's foreground toward white or
  black until it reaches 10.8:1 on every surface; `inkMuted` is `ink` faded toward `canvas` until its
  worst surface is 6.7:1. The palette's own muted foreground is no longer read.
- **An accent-tinted selection.** `selection` is the palette's selection colour mixed 40 % toward the
  accent and moved to `raised`'s luminance, so ink reads on it as on hover and the selected row, tab
  or tree item reads as "the accent is here".

The audit's floors (4.5:1 text, 3:1 glyphs) are unchanged and still gate the generator.

## Rationale

Ported themes looked washed out beside Dark and Light. Measured: ink as low as 6.5:1 (Solarized
Dark) and 7.5:1 (One Dark Pro) against 12.6:1 in Dark; muted text at 4.7-5.4:1, just over the
floor; `raised` within 1-4 % of `panel` in most palettes, so hover and active tabs barely showed;
and a grey selection. Because muted text sat on the floor, the Islands frame (decision 141) could
not step far from `panel` without breaking it: 34 of 43 ported themes stopped under JetBrains'
1.20:1 and drew a 1 px edge round every island. With muted ink at 6.7:1 every bundled theme reaches
1.20:1, so no bundled theme draws the edge.

Preman ports the same palettes and already solved these with the ladder, the ink targets and the
tinted selection; matching it keeps the two apps' themes alike and the arithmetic is shared.

## Consequences

- Every ported theme module changed; the palettes did not. Text is brighter (dark) or darker (light)
  than the palette author's, which is the trade for legibility.
- A user theme with weak muted text still gets the capped frame and the island edge; the test for
  that uses a user theme now that no bundled one caps.
- `selection` and `raised` share a luminance, so a hovered selected row differs from a hovered one
  by hue only, as in Preman.
