# 184: Window material lets the desktop through the frame, never the islands

Status: Accepted

## Decision

`appearance.windowMaterial` is `solid`, `subtle` or `strong`, and defaults to `strong`. It decides
how much shows through three surfaces, and only those:

- the window frame behind the islands, the main toolbar, the stripes and the status bar, over the
  OS's own material: on macOS under-window vibrancy for Subtle and the lighter sidebar vibrancy for
  Strong, and from Windows 11 22H2 (build 22621) on Mica for Subtle and Acrylic for Strong;
- menus, context menus, toolbar dropdowns, popovers such as the database switcher and the data
  source picker, over the window behind them,
  blurred 12 px, and the Database tool window's toolbar, which stays at the top of the tree while
  its rows scroll beneath it, in the pane's own colour at the menus' opacity and blur;
- Find Action, over the dimmed window behind it, blurred 16 px.

| Material | Frame       | Menus       | Find Action | Text on the frame |
| -------- | ----------- | ----------- | ----------- | ----------------- |
| Solid    | 100 %       | 100 %       | 100 %       | `inkMuted`        |
| Subtle   | 98 % / 96 % | 99 % / 94 % | 96 % / 94 % | `inkMuted`        |
| Strong   | 35 %        | 75 %        | 65 %        | `ink`             |

(Subtle: dark scheme / light scheme.) Islands stay opaque in every material: the editor, the
result grid, every tool window and its tabs, code completion, tooltips, Quick Documentation, dialog
bodies, the value panel and the grid's cell editors with their date picker. The modal scrim stays a 60 % dim with no blur.

The material in force falls back to Solid under a High contrast theme (`contrast: "aaa"`), the
Classic window style, and the OS's Reduce transparency (`prefers-reduced-transparency` in the
renderer, `nativeTheme.prefersReducedTransparency` in main). The setting keeps the choice, so it
comes back when the fallback ends. Linux and older Windows draw no native material: there the
window keeps its opaque frame colour, the renderer's translucent frame composes back onto it, and
only menus and Find Action show the blur.

`appearance/material.ts` holds the tokens and the fallback, shared by main and the renderer.
`apply.ts` writes them as `--tc-window-fill`, `--tc-frame-fill`, `--tc-frame-ink-muted`,
`--tc-menu-fill`, `--tc-menu-backdrop`, `--tc-palette-fill` and `--tc-palette-backdrop`, and sets
`data-material` on the root. Main's `nativeMaterial` (`main/chrome.ts`) picks the OS material; when
it draws one, the window's background and the Windows caption band go transparent.

## Rationale

The user asked for both a restrained and an exaggerated look, with the exaggerated one by default.
Apple's Liquid Glass, Fluent's Mica and Acrylic, and the tools that adopted them (Raycast, Warp,
Arc) agree on where translucency belongs: the window's backdrop and what floats briefly over
content. JetBrains Islands, VS Code, Linear and TablePlus keep every working surface solid, and the
reception of Liquid Glass (Apple dialling it back in iOS 26 beta 3 and adding Clear and Tinted in
26.1) shows what happens when text sits on glass. So the material touches the frame and the
overlays and never the editor or the grid, where people read for hours.

At 35 % a bright desktop washes `inkMuted` out on the dark frame, so Strong draws the frame's text
in `ink`. Strong first sat at 55 % over under-window vibrancy and Mica, and the frame read as solid
grey on macOS whatever the alpha: Electron clears a macOS window's own backing only when the window
is created with vibrancy, and the window got its vibrancy after creation, so the material drew under
an opaque backing. OpenChamber, which shows the desktop through its sidebar, creates its window with
`vibrancy: "sidebar"` and `visualEffectState: "active"`; TableCraft now does the same, with
Strong on the sidebar material and Acrylic and a 35 % frame. Subtle stays at 98 % on the dark frame because `inkMuted` there holds 4.49:1 over a white
desktop, and drops under AA (4.17:1) by 90 %. Alpha goes on the background colour rather than
`opacity`, so text and icons stay solid. The window is never created with `transparent: true`,
which loses resizing and the window shadow on macOS and Windows; vibrancy and Mica need only a
clear background colour.

## Consequences

- A new floating surface picks a side: `bg-menu backdrop-menu` for a menu-like list, `bg-raised` for
  anything people type into or read data in.
- A bar that sits on the frame paints nothing itself and takes `FRAME_SURFACE`, or it doubles the
  frame's alpha.
- A macOS window is always created with vibrancy and a clear background, even when it launches
  Solid, which drops the vibrancy right after creation, so a later switch to Subtle or Strong shows
  through without a relaunch. Its background stays clear under Solid too, and the renderer paints the
  opaque ground. Vibrancy stays `active` when the window loses focus, as OpenChamber's does.
- `main/windowMaterial.ts` sets vibrancy or Mica only when it changes, since reapplying it on every
  settings change flashes the window.
- Chromium's partial swap blends a repaint over the old frame in a transparent window, leaving a
  faded copy of changed text in the frame, so `keepTranslucentRepaintsClean` turns it off on macOS
  and Windows at launch.
- Smoke tests that read the window's background colour on macOS see it clear unless they set
  `windowMaterial` to `solid`.
