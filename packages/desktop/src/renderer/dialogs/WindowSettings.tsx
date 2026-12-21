import { useId } from "react";
import {
  canUseMaterial,
  WINDOW_MATERIALS,
  WINDOW_STYLES,
  type WindowMaterial,
  type WindowStyle,
} from "@table-craft/desktop/appearance/themes.js";
import { FieldRow } from "@table-craft/desktop/renderer/dialogs/parts.js";
import { update } from "@table-craft/desktop/renderer/dialogs/settingsParts.js";
import { canReduceBorders } from "@table-craft/desktop/renderer/appearance/tokens.js";
import { themeOf, useSettings } from "@table-craft/desktop/renderer/state/settings.js";
import { cn } from "@table-craft/desktop/renderer/ui/cn.js";

const WINDOW_STYLE_LABELS: Readonly<Record<WindowStyle, string>> = {
  islands: "Islands",
  classic: "Classic",
};

const WINDOW_MATERIAL_LABELS: Readonly<Record<WindowMaterial, string>> = {
  solid: "Solid",
  subtle: "Subtle",
  strong: "Strong",
};

/** Window style, material and Reduce borders; all apply at once through the renderer's variables. */
export function WindowFields() {
  return (
    <>
      <WindowStyleField />
      <WindowMaterialField />
      <ReduceBordersField />
    </>
  );
}

/** Islands draws each pane as a card on the window frame, as JetBrains' 2025.3 look does (decision 141). */
function WindowStyleField() {
  const windowStyle = useSettings((state) => state.settings.appearance.windowStyle);
  return (
    <FieldRow label="Style">
      <div role="radiogroup" aria-label="Window style" className="flex gap-gap">
        {WINDOW_STYLES.map((style) => (
          <label key={style} className="flex items-center gap-1">
            <input
              type="radio"
              name="windowStyle"
              checked={windowStyle === style}
              onChange={() =>
                update((current) => ({ ...current, appearance: { ...current.appearance, windowStyle: style } }))
              }
            />
            {WINDOW_STYLE_LABELS[style]}
          </label>
        ))}
      </div>
    </FieldRow>
  );
}

/** Classic and a high contrast theme stay solid whatever this says, so the choice greys out there (decision 184). */
function WindowMaterialField() {
  const windowMaterial = useSettings((state) => state.settings.appearance.windowMaterial);
  const unavailable = useSettings(
    (state) => !canUseMaterial(themeOf(state).theme, state.settings.appearance.windowStyle),
  );
  return (
    <FieldRow label="Material">
      <div
        role="radiogroup"
        aria-label="Window material"
        aria-disabled={unavailable}
        className={cn("flex gap-gap", unavailable && "text-ink-muted")}
      >
        {WINDOW_MATERIALS.map((material) => (
          <label key={material} className="flex items-center gap-1">
            <input
              type="radio"
              name="windowMaterial"
              disabled={unavailable}
              checked={windowMaterial === material}
              onChange={() =>
                update((current) => ({ ...current, appearance: { ...current.appearance, windowMaterial: material } }))
              }
            />
            {WINDOW_MATERIAL_LABELS[material]}
          </label>
        ))}
      </div>
    </FieldRow>
  );
}

/** High contrast keeps every line whatever this says, so the box greys out there (decision 183). */
function ReduceBordersField() {
  const reduceBorders = useSettings((state) => state.settings.appearance.reduceBorders);
  const highContrast = useSettings((state) => !canReduceBorders(themeOf(state).theme));
  const id = useId();
  return (
    <FieldRow label="Borders" htmlFor={id}>
      <label className={cn("flex items-center gap-cell", highContrast && "text-ink-muted")}>
        <input
          id={id}
          type="checkbox"
          disabled={highContrast}
          checked={reduceBorders}
          onChange={(event) => {
            const checked = event.target.checked;
            update((current) => ({ ...current, appearance: { ...current.appearance, reduceBorders: checked } }));
          }}
        />
        Reduce borders
      </label>
    </FieldRow>
  );
}
