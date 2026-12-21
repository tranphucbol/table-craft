// Whole class names, so Tailwind finds them when it scans the source.

/**
 * A tab with Reduce borders on (decision 183): no full-height divider or underline, a rounded fill
 * inset from the strip's edges by transparent borders, so the tab keeps its height and the strip its
 * size, and a short divider centred on its right edge. The divider hides beside the selected tab
 * (`data-active`) and a hovered one, whose fill already parts them, and after the last tab.
 */
export const REDUCED_TAB =
  "reduced:relative reduced:rounded-md reduced:border-y-2 reduced:border-transparent reduced:bg-clip-padding reduced:after:absolute reduced:after:top-1/2 reduced:after:right-0 reduced:after:h-4 reduced:after:w-px reduced:after:-translate-y-1/2 reduced:after:bg-line reduced:last:after:hidden reduced:data-active:after:hidden reduced:hover:after:hidden reduced:[&:has(+[data-active])]:after:hidden reduced:[&:has(+:hover)]:after:hidden";

/**
 * The selected tab, as JetBrains Islands draws it: the selection tint inside a rounded accent outline,
 * which marks it without an underline and outweighs the canvas around it.
 */
export const REDUCED_SELECTED_TAB = "reduced:bg-selection reduced:inset-ring reduced:inset-ring-accent/60";

/**
 * A tree row with Reduce borders on: its hover and selection fill draw as a rounded shape inset from
 * the pane's sides, instead of a band from edge to edge.
 */
export const REDUCED_TREE_ROW =
  "reduced:rounded-md reduced:border-x-4 reduced:border-transparent reduced:bg-clip-padding";
