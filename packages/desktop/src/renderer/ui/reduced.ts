// Whole class names, so Tailwind finds them when it scans the source.

/**
 * A tab with Reduce borders on (decision 183): no border, so its rounded fill keeps round corners, and
 * a short divider centred in the gap after it. The strip pads it from its edges (`REDUCED_TAB_STRIP`,
 * `REDUCED_ROW_TAB_STRIP`). The divider hides beside the selected tab (`data-active`) and a hovered
 * one, whose fill already parts them, and after the last tab.
 */
export const REDUCED_TAB =
  "reduced:relative reduced:rounded-md reduced:border-0 reduced:after:absolute reduced:after:top-1/2 reduced:after:-right-0.5 reduced:after:translate-x-1/2 reduced:after:h-4 reduced:after:w-px reduced:after:-translate-y-1/2 reduced:after:bg-line reduced:last:after:hidden reduced:data-active:after:hidden reduced:hover:after:hidden reduced:[&:has(+[data-active])]:after:hidden reduced:[&:has(+:hover)]:after:hidden";

/** The editor tab strip with Reduce borders on: 6 px around each tab's fill on every side, as JetBrains Islands
 * leaves it. The strip grows to `--tc-tab-strip-height` to make that room, and the tool window headers with it. */
export const REDUCED_TAB_STRIP = "reduced:h-(--tc-tab-strip-height) reduced:gap-1 reduced:p-1.5";

/** An editor tab inside `REDUCED_TAB_STRIP`, as tall as the strip leaves inside its padding. */
export const REDUCED_TAB_HEIGHT = "reduced:h-full";

/** A row-high tab strip, such as the result tabs, grown to the editor strip's height so its tabs match the editor tabs. */
export const REDUCED_ROW_TAB_STRIP = "reduced:h-(--tc-tab-strip-height) reduced:gap-1 reduced:p-1.5";

/**
 * The selected tab, as JetBrains Islands draws it: the selection tint inside a rounded accent outline,
 * which marks it without an underline and outweighs the canvas around it.
 */
export const REDUCED_SELECTED_TAB = "reduced:bg-selection reduced:inset-ring reduced:inset-ring-accent/60";

/**
 * A tree row with Reduce borders on: its hover and selection fill draw as a rounded shape inset from
 * the pane's sides by transparent side borders. The fill is clipped to inside them, so the corners
 * are wider than tall by the border's 4 px, or the fill's own corners would come out flattened.
 */
export const REDUCED_TREE_ROW =
  "reduced:border-x-4 reduced:border-transparent reduced:bg-clip-padding reduced:[border-radius:calc(var(--radius-md)+4px)/var(--radius-md)]";
