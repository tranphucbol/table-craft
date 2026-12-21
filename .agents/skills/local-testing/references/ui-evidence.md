# Evidence video of a UI change

A reviewer who never runs the app should still see what a change did. Stills in
`docs/evidence/NNN/` prove each state; when the change is a chain of actions, the pull request also
gets one short, silent, subtitled video: an MP4, and a GIF of it that GitHub shows inline. It is
built from pictures the app produced, never from prose about them.

## 1. Plan before you capture

Write down two things before you record:

- the one sentence the reviewer should leave with ("Typing a note stops the auto-deny and the agent
  reads it");
- one line per slide, each the point that slide makes.

Drop every slide that does not change what the reviewer knows. Aim for six slides or fewer; the
script warns past six and refuses past ten. The plan is your notes; it does not go in the PR.

## 2. Capture: stills for a state, a clip for a chain of actions

Pick by what the change is, not by what is easier to shoot.

- **A state** (a label, a colour, a layout): `evidenceFor("NNN")` stills, as SKILL.md step 4 says.
  For a before and after, take both of the same scene, same theme, density and window size.
- **A chain of actions** (type then the countdown stops then deny, a dialog that opens, a list that
  updates): a recorded clip. Never a row of screenshots standing in for motion; the reviewer cannot
  see what happened between them.

A clip is one continuous recording made by the smoke scenario itself, in the headless box, with
`evidenceClipFor("NNN")` from `test/e2e/evidenceClip.ts`. It reuses the README's CDP screencast
(decision 036): every frame the window paints, at its own time, so typing, fades and the agent's
answer arriving are all in it. It records only while `TABLE_CRAFT_EVIDENCE_DIR` is that plan's
folder; otherwise each call only does the action, so the scenario stays a normal test.

```ts
const recordNote = evidenceClipFor("183");

const clip = await recordNote(running!.app, page, "deny-with-note");
await clip.moment("waiting", chip(page)); // the clip's second and the element's box
await clip.pause(); // holds the picture, only while recording
await chip(page).click();
await clip.type(note, DENY_NOTE); // types visibly while recording, fills otherwise
await clip.moment("held", dialog.getByTestId("mcp-approval-countdown"));
await clip.stop(); // writes the clip and its moments
```

```sh
TABLE_CRAFT_EVIDENCE_DIR=docs/evidence/NNN bun run test:smoke:headless test/e2e/<file>.smoke.test.ts
```

`docs/evidence/NNN/<name>.mp4` is the clip, and `<name>.moments.json` holds each `moment()`: `at`,
its second in the clip, and, when given a locator, `box`, the element's box in CSS pixels, with the
window's `viewport`. Those become the manifest's caption times and marks, so nothing is guessed from
pixels.

- Keep the scenario's assertions between the clip's steps: the clip shows what the test checked.
- `clip.type` types a character per frame, so the clip passes the motion check below; `fill` jumps.
- Smoke profiles set `motion: "off"`, so fades do not show; the evidence shows the states, not the
  animation.
- The box is Linux with its own fonts. That is fine for a flow; for a macOS-only look, take stills
  on the host.

## 3. Slides

Each slide is a screenshot, a clip, or (only for what you could not capture) a line of text, with a
subtitle strip below it.

- One point per slide.
- Build on one picture. Before then after of the same scene, with the change highlighted, beats a
  cut to an unrelated screen. A highlight is the one accent colour and means "this changed" on
  every slide.
- Point at the change with a highlight box, not a description of where it is.
- A label sits on the thing it names, in plain words: "note", not "Field: added".
- Never a bullet list, a status table or a row of unconnected boxes.
- Never caption what the picture already shows, and never give one fact twice.

Be honest about what the video covers:

- Show the outcome of each thing the change set out to do: done, failed, or not checked.
- A visible change you did not capture (another theme, Windows, a state you could not reach) gets a
  text slide that says so and names what changed.
- Never draw a screen you did not capture: no mockup, no HTML imitation of the app, no edited
  screenshot. Never invent a number.

## 4. Subtitles

One line per slide, about ten words (the script refuses more than fourteen), saying the slide's
point in meaning, not labels: "Typing a note stops the countdown", not "After: footer". It sits in a
fixed strip below the slide and never covers it.

A clip gets one caption per step of the flow instead of one subtitle: each caption changes when the
clip reaches the step it names, timed from `moments.json`.

## 5. Render

Write the manifest in a temp directory (paths are relative to it; absolute paths work too):

```json
{
  "out": "out",
  "slides": [
    {
      "clip": "/abs/docs/evidence/183/deny-with-note.mp4",
      "speed": 0.85,
      "viewport": 1200,
      "captions": [
        { "from": 0, "to": 2.1, "text": "The agent asks to run an UPDATE" },
        { "from": 2.1, "to": 6.3, "text": "Typing a note stops the auto-deny countdown" },
        { "from": 6.3, "text": "Enter denies, and the agent reads the note" }
      ],
      "marks": [{ "at": 4.9, "for": 1.6, "x": 24, "y": 700, "w": 120, "h": 20, "label": "paused" }]
    },
    {
      "image": "/abs/docs/evidence/183/04-activity-note.png",
      "viewport": 1200,
      "subtitle": "Agent Activity keeps the note"
    }
  ]
}
```

Caption and mark times are seconds of the clip as recorded, read from `moments.json`; `speed` below
1 replays the whole clip slower and the script scales the times with it. A mark is a highlight box
that fades in at `at` and out after `for` seconds; its box is the moment's, in CSS pixels of
`viewport`. Put a mark only where the element is already on screen at that second. A still's
`highlight: [{ x, y, w, h, label }]` works the same way.

```sh
node .agents/skills/local-testing/scripts/evidence_video.mjs "$T/evidence.json"
```

It needs `ffmpeg` and Chrome on the host (`CHROME=/path/to/chrome` when it is not in the usual
place). A highlighted slide appears bare and then the highlight fades in; slides fade into one
another, and a clip plays in the slide area with its caption below.

Each slide holds at least one second for every three words it adds (its subtitle, and any text or
label the previous slide did not have), and never less than two seconds. `"hold"` lengthens a
slide. On a clip, each caption's window at the replay speed must give its words that time; the
script names a short caption and suggests a later `to`, fewer words or a lower `speed`.

`out/` gets `evidence.mp4`, `evidence.gif`, `check-NN.png` (one frame per slide) and `holds.txt`.

## 6. Verify

- The script measures each slide's hold from the encoded file and exits 1 with `TOO SHORT` when a
  hold falls under what its words need. A clip gets one row per caption.
- It checks that each clip moves: the longest unbroken run of changed frames must last at least
  0.15 s. A screencast of typing does; a row of stills stitched together does not, and it refuses.
- Open every `check-NN.png`. They are 720 px wide, about the size the PR shows: the subtitle reads,
  covers nothing, and each highlight is on the thing it names.
- Fix the manifest and render again until both hold. If the render cannot be made to work, say so in
  one line in the PR and attach the stills instead.

## 7. Attach

The GIF shows inline in a pull request; an MP4 link does not play there, so it goes below as the
full-quality link. Both go on the `chore/pr-evidence` branch through the create-pr skill:

```sh
python3 .agents/skills/create-pr/scripts/upload_evidence.py --file "$T/out/evidence.gif"
python3 .agents/skills/create-pr/scripts/upload_evidence.py --file "$T/out/evidence.mp4"
```

Put the GIF under the checklist item it proves, with `[evidence.mp4](url)` below it. Nothing from
this lands in the change: the clips stay in `docs/evidence/NNN/` (git-ignored), the manifest and the
render in the temp directory.
