# GitHub Contribution Music — Architecture (Phase 1)

Status: implemented (phases 1–5). Research date: 2026-12-19. Section 6 records how the build
differed from this plan.

## 1. What the GitLab reference does

Source read (read-only): `gitlab/app/assets/javascripts/easter_eggs/contribution_music/`
(`vue_in_place.js`, `in_place_controls.js`, `shimmer.js`, `synth.js`, `utils.js`,
`constants.js`, `visualizer.js`, `trigger.js`, `index.js`) and the matching specs in
`spec/frontend/easter_eggs/contribution_music/`.
The song model and synth arrived in commit `de641c40` ("Add song model and synth engine"). The
in-place player on the Vue calendar arrived in `a3e2cabd` ("Support contribution music on Vue
activity calendar", branch `contribution-music-vue-calendar`). I take these to be !257967 and
!262037, but the commit messages don't name the MRs, so I haven't confirmed the numbers.
`in_place.js` (the legacy SVG-calendar player) was deleted in `fe070d7`. Only `vue_in_place.js` exists now.

| Concept | GitLab behaviour |
|---|---|
| Dates → weeks | `buildWeeks` builds the same 12 months the calendar shows from a JSON `{date: count}` map, pads to whole weeks (padding = `{date:null}`), then chunks by 7. |
| Weekday → pitch | Row *i* gets scale degree `i × 2` (every other note, so stacked days form chords) above MIDI 48 plus a key offset. The list is reversed so the top row is highest. |
| Intensity | Level (0–4) picks one of four *voices* (pluck → bell → long bell → sustained pad). Level 0 is silence. Each column's gain is `1/√(active days)`, so a full week isn't louder than a sparse one. |
| Per-week variation | Weeks are ranked by total count, and the rank shifts the whole column ±2 scale degrees (busy weeks sit higher). |
| Song settings | Derived from the data: key = busiest month, scale = mean level of active days (darker → brighter pentatonics), tempo = density (sparse → faster, 95–204 BPM). 2 columns per beat. |
| Scheduling | A classic lookahead scheduler: `setInterval(25 ms)` schedules notes up to 120 ms ahead on `AudioContext.currentTime`, and pushes `{column, time}` into a queue. A rAF loop drains the queue against the audio clock and calls `onColumn` / `onPosition` / `onEnd`. A `null` sentinel marks the end. |
| Playhead | A 2px absolutely positioned div in the grid. Its x position is interpolated within each week from **unrounded** `getBoundingClientRect` lefts, so fractional cell widths don't drift. The scroller is kept centred on it. A ResizeObserver re-measures mid-song. |
| Cell glow | The Web Animations API on the existing cells (never re-rendered or restyled, so tooltips and keyboard navigation survive). A gradient "comet" sweeps across each active cell, after which the cell is held in a per-level highlight colour with `fill: forwards`. Reduced motion uses a plain colour fade and a stepped playhead. |
| End / stop | `clear()` disconnects the ResizeObserver, removes the playhead, cancels the holds, and replaces them with a 2 s hold + 1.5 s fade (`fill: backwards`). Glows **still running** at the end are included (the final-week fix). |
| Async safety | Every callback checks `run`, which is nulled on stop. `hold()` checks `current === run`. The player's async `start()` calls `stop()` first, so a restart never orphans a run. The bus is faded out, then disconnected. |
| Load / retry | MutationObserver waits for the grid (`aria-busy`). The fetch is guarded by `isFetching` and goes through `AjaxCache`, which dedupes requests. A failed fetch keeps observing and fetches again once the calendar's own retry re-renders the grid. If the cell count ≠ the week count, no button is shown. |

### Review-driven edge cases to carry over
1. Fetch failure → keep watching and retry once. No duplicate in-flight requests.
2. Cell/week mismatch → refuse to set up rather than animate the wrong cells.
3. Fractional cell widths → measure with unrounded rects and average the step over the year.
4. ResizeObserver → one per run, disconnected in `clear()`.
5. Stale callbacks → token or run identity checks on every async edge (player callbacks, `animation.finished`, `context.resume()`).
6. Final week → cells whose glow hasn't finished when the song ends still get held and faded.
7. Full teardown → no interval, rAF, observer, animation or audio node survives `destroy()`.

**Licence.** GitLab CE code outside `ee/` is MIT. The reuse would be legal with attribution, but per your instructions we will write our own code. Pitch and scale facts (pentatonic intervals, MIDI → Hz) are not copyrightable. Voice tuning, colours and timing constants will be chosen independently. The README will credit GitLab's Easter egg as the inspiration.

## 2. What GitHub actually serves (verified 2026-12-19)

The profile page `github.com/<user>` lazy-loads the calendar through
`<include-fragment src="/<user>?action=show&controller=profiles&tab=contributions&user_id=<user>">`.
The same markup is available at `/users/<user>/contributions`. The rendered DOM (checked in a live
browser and in raw HTML for two years) looks like this:

```
div.js-yearly-contributions
  div.js-calendar-graph[data-graph-url][data-from][data-to]      (overflow: hidden)
    div                                                           (overflow-x: auto ← the scroller)
      table.ContributionCalendar-grid.js-calendar-graph-table[role=grid]  (position: relative)
        thead → month labels (td.ContributionCalendar-label colspan=N)
        tbody → 7 <tr>, one per WEEKDAY (Sun..Sat), each = label td + 53 columns
          td.ContributionCalendar-day[data-date="2026-12-19"][data-level="0..4"]
             [data-ix=<week column>][id="contribution-day-component-<row>-<col>"]
          bare <td></td> for padding before the range start / after today
  tool-tip[for="contribution-day-component-r-c"]  "8 contributions on December 14th." /
                                                  "1 contribution on …" / "No contributions on …"
  legend: div.float-right.d-flex > span "Less", 5 × div#contribution-graph-legend-level-N, span "More"
```

Key differences from GitLab:
- **The table is row-major (rows = weekdays).** Weeks are columns, so we transpose by `data-ix`.
- **Dates come from the DOM** (`data-date`, already in the user's calendar timezone). No JSON
  fetch and no timezone maths are needed, and the "cells vs. weeks" mismatch can only happen if
  GitHub changes its markup. We still validate it.
- **Weeks always start on Sunday.** There is no first-day-of-week setting.
- **Levels are per-user quartiles,** not fixed thresholds. Exact counts exist only as English
  tooltip text. The heading (`h2#js-contribution-activity-description`, "3,940 contributions in
  the last year") gives a total we can cross-check.
- **Colours come from Primer CSS variables** (`--contribution-default-bgColor-0..4`) and the theme
  from `html[data-color-mode]`/`data-dark-theme`. Cells are 10×10 with 3px border-spacing; browser
  zoom or a narrow pane makes them fractional, and the calendar scrolls horizontally on narrow viewports.
- **Navigation is Turbo** (soft page loads). The year links (`?tab=overview&from=…&to=…`) and the
  contribution-settings toggle replace the calendar subtree without a page load.

## 3. Proposed architecture

```
manifest.json                 MV3, Firefox (browser_specific_settings.gecko)
src/
  content/
    loader.js                 classic script: dynamic import() of main.js (see Risk R1)
    main.js                   wires everything up; owns the per-calendar lifecycle
    github-calendar.js        DOM adapter: find + validate + extract → Calendar model
    calendar-watcher.js       MutationObserver + turbo:load → mount/unmount per calendar node
  music/
    theory.js                 scales, midiToFrequency, pitch mapping (pure)
    song-generator.js         Calendar → Song {columns, bpm, key, scale} (pure, deterministic)
    audio-engine.js           Web Audio synth + lookahead scheduler (no DOM)
    player.js                 session/token state machine: idle→playing→paused→idle
  visualizer/
    geometry.js               unrounded column measurement, playhead x(t)
    playhead.js               the one added element, plus scroll-follow
    cell-effects.js           glow / hold / fade via element.animate, all tracked for cancel
  ui/
    controls.js               shadow-DOM host with a play/stop button and a status label (aria-live)
    styles.css                bundled into the shadow root, using GitHub CSS vars through inheritance
  platform/
    browser.js                the only file touching `browser.*` (future Chrome shim)
tests/  unit (Vitest + happy-dom), fixtures (trimmed real markup), e2e (Playwright Firefox)
docs/   README, architecture
```

**Data model** (from `github-calendar.js`):
```js
{ weeks: Day[][],                       // weeks[col][weekday], always 7 long
  totalFromHeading: number|null }
Day = { date: "2026-12-19" | null,      // null = padding
        level: 0..4,
        count: number|null }            // null when the tooltip is missing or unparseable
```
The tooltips sit inside the table rows in the served HTML, so the HTML parser moves them out of the table. They are therefore looked up by id across `.js-yearly-contributions`. Unit tests use jsdom because happy-dom gets this move wrong and drops the tooltip text.

Validation rejects the calendar (no button, logged once) unless there are 7 day rows, every
`data-ix` column holds the same 7 slots, the dates strictly increase by 1 day down a column and by
7 across, and levels are 0–4. Counts are used only if *every* non-padding day parsed. Otherwise
`count = null` everywhere and the music falls back to levels.

**Song generation** (pure, unit-tested, no randomness): it keeps the GitLab *ideas*, implemented
independently:
- Row → pitch: a pentatonic scale, rows are a fixed number of scale degrees apart, so a full week sounds consonant. Sunday is the highest row.
- Level → voice/velocity/duration. Silence is preserved as empty steps, not skipped.
- Derived key/scale/tempo from the data (busiest month, mean level, density), so the output is
  deterministic: the same calendar always gives the same song. A tempo override hook is reserved for later.
- When exact counts exist they shape *velocity within a level*. Levels alone still produce a full song.

**Audio engine**: a lookahead scheduler on the audio clock, as in the reference. `AudioContext`
is created lazily inside the click handler, and every session gets an id. `pause()` =
`context.suspend()` (the audio clock freezes, so the visuals freeze with it); `resume()` = `context.resume()`.
`stop()` cancels the interval and rAF, fades and disconnects the session bus, and bumps the
session id so any late callback is dropped. `destroy()` closes the context.

**Visuals**: the only element we add is the playhead. It goes into the scroll wrapper (made
`position: relative` for the run and restored afterwards), because the table can't validly take a
`<div>` child. Cells are animated, never re-classed. All animations live in a per-run registry, so
stop/destroy can `cancel()` them. The highlight palette is derived from GitHub's accent / level
variables, so light, dark and high-contrast themes work. `prefers-reduced-motion` switches to a
stepped playhead and plain fades.

**Lifecycle**: `calendar-watcher` mounts one controller per `table.ContributionCalendar-grid`
node it sees. When that node leaves the DOM (year switch, Turbo navigation) the controller is
destroyed, which stops audio, removes the UI and disconnects observers. A WeakMap keyed by node
prevents double mounts.

**Permissions**: a content script on `https://github.com/*` only. No `storage`, no background
script, no network. All data is read from the page the user is already viewing.

## 4. Testing plan
- Unit (Vitest + happy-dom, plus fakes for `AudioContext`, `ResizeObserver`, `Element.animate` and
  rAF with a controllable clock): extraction and validation against trimmed real fixtures
  (aligned year, padded year, empty year, missing tooltips), transposition order, week grouping,
  pitch and intensity mapping, determinism, empty input, cancellation, repeated play/stop, stale
  callbacks, observer cleanup, playhead geometry with fractional widths, final-week hold/fade.
- Integration (Playwright, Firefox): load the content modules into a static page built from the
  fixture markup and drive play/stop. Playwright can't load Firefox extensions, so the
  real-extension check is manual with `web-ext run` / `about:debugging` on live GitHub.

## 5. Technical risks

| # | Risk | Mitigation / to verify in Phase 2 |
|---|---|---|
| R1 | Neither Firefox nor Chrome supports `"type":"module"` content scripts in MV3. | **Decided and verified (Phase 2):** a classic `loader.js` does `import(runtime.getURL('src/content/main.js'))`, with `src/*` in `web_accessible_resources`. It works in Firefox 161. `web-ext lint` gives one warning (`UNSAFE_VAR_ASSIGNMENT`) for the dynamic import; the path is a constant, so this is expected. |
| R2 | GitHub DOM is undocumented and changes. | Selectors are concentrated in one adapter with strict validation, plus a fixture test per known variant. On failure we don't inject anything and we log one console warning. |
| R3 | Exact counts only come from English tooltip text. | Parse defensively; any failure → levels-only mode. Never invent counts. |
| R4 | Page CSP vs. extension styles in the shadow root. | **Verified:** GitHub's CSP allows only `'unsafe-inline'` and `github.githubassets.com` for styles, but a `<link>` to `src/ui/styles.css` in the shadow root loads in Firefox 161. The playhead and the cell effects use the CSSOM and Web Animations, which CSP doesn't restrict. If the link ever fails, the controls fetch the same file and inline it. |
| R5 | Xray wrappers: calling `cell.animate()` with content-script keyframe objects. | **Verified:** it works from the content script with no `cloneInto`. The page sees the animations through `getAnimations()`, which the live checks use. |
| R6 | Autoplay policy. | **Done:** the context is created and resumed from the click. If it isn't running within 1.5 s, the player shows "Audio is blocked…" and goes idle. |
| R7 | MV3 host permissions are user-revocable in Firefox. | Detect that the script isn't running (nothing to do) and document it in the README. |
| R8 | Turbo cache restores stale DOM snapshots (with our button inside). | **Handled, but the plan wasn't enough:** profile tabs are Turbo *frame* navigations (`soft-nav:start`, `turbo:before-frame-render`), and they snapshot the page without firing `turbo:before-cache`. Going back then restored a dead copy of the controls next to the new ones (caught by the live checks). Now every mount first removes anything carrying `data-contribution-music` from that calendar's section. Full Turbo visits are still handled through `turbo:before-cache`. |
| R9 | Narrow viewports scroll the calendar, and the scroller is GitHub's. | Scroll-follow only while playing, and leave scroll position alone afterwards. |
| R10 | Users with an empty or very sparse year. | **Done:** an empty calendar gets a disabled play button that says why. A sparse one still plays, with a bass note under each active bar so it doesn't sound like isolated blips. |

## 6. As built (phases 3–5)

**Music (weekly playback).** `music-generator.js` makes each calendar week one step of the song.
The week's active days sound together as a chord, held for the step; the song then moves to the
next week. The rows are chord tones two pentatonic scale steps apart, Sunday highest. Each note's
velocity is divided by √(active days in the week), so full weeks aren't louder than sparse ones,
and a separate `strength` (0–1) carries how busy the day was, for the visuals. A whole year takes
14–20 s (2.6–3.8 weeks per second, slower for fuller calendars).

An earlier build gave every day its own time slot (7 per week) and swept a thin bar across each
column. It was replaced with weekly steps so that a week is heard and seen as one unit.

Clicking a day with contributions plays that day's note on its own (`src/content/cell-preview.js`):
the same pitch and voice as in the song, at the day's own strength rather than balanced against its
week, in a short session of its own, with a brief glow on the cell. It works while the song plays or
not, leaves GitHub's click handling alone, and ignores days without contributions.

Voices are synthesized from scratch as marimba-like tones: a sine fundamental with quickly decaying
overtones at ×4 and ×10 (a tuned marimba bar's partials), in a soft, a hard and a low bass variant.
The output chain is session bus → master gain (the volume slider, 0.7 by default) → compressor
(threshold −12 dB, ratio 4) → makeup gain (+4 dB, `OUTPUT_GAIN_DB`) → speakers.

The makeup gain sits after the compressor so the lift is uniform and doesn't change the balance
within a chord. It is the only fixed gain stage: raising loudness means adjusting it, not adding
another.

Headroom estimate (not re-rendered since the makeup gain was added or raised):
- With no makeup gain, a render of a dense year with `scripts/render-song.mjs` at the default
  volume peaked at about −10 dBFS, with no clipping and no non-finite samples.
- With +4 dB, peaks should be near −6 dBFS at the default volume.
- At full volume the master adds 3.1 dB before the compressor, which takes back much of that on
  the loud chords. That should leave a few dB of margin below 0 dBFS, including for the short
  transients the compressor's attack lets through.

**Playback.** `player.js` groups the notes into one bucket per step, empty weeks included, and
schedules each step's notes for the same start time. It schedules up to 1.2 s ahead on the audio
clock, so Firefox's 1 s timer throttling in background tabs doesn't cause gaps.

A frame loop reports each step (`onStep({ step, notes })`) once the clock reaches it, and only the
current step: weeks passed while frames were stopped (a hidden tab) are skipped. Pause suspends the
AudioContext, which freezes the clock that the music and visuals share, so the current week holds.

Every playback has a token, and every async continuation (the unlock, resume, a listener's
re-entrant stop) checks it.

**Visuals (weekly, active days only).** The playhead is a thin purple bar (Primer's
`--fgColor-done`) spanning the seven rows. It is a continuous progress indicator.

The player reports progress from the audio clock on every animation frame. The visualizer turns
that into a fractional week (`position × stepCount`) and places the bar in proportion between that
week's left edge (the middle of the gap before its column) and the next week's
(`edgeAtPosition`). So the bar is exactly on a week's edge when that week's chord starts, and
crosses the week while it plays.

There is no CSS transition and no timer of its own. Every position comes from the audio clock, so
the bar can't drift from the music, and it freezes while paused, because the clock and the
progress reports stop.

With reduced motion, progress reports don't move the bar. It jumps to each week's edge when that
week's step is reported.

Only days with contributions are animated. A day counts as active by its exact count when the
calendar has counts, otherwise by its level, using the calendar data rather than the week index.
Days without contributions and padding cells are never animated. The playing week's active days
are lit in the same call. Each glow holds at a strength set by its note (busier days are brighter
and scale more), then settles back over the second half of the week. When the next week starts,
the previous week's glows are cancelled, so only one week is ever lit. There is no trail, halo or
end-of-song fade.

The bar is the gap minus 1 px wide (at most 2 px). At a week's edge it sits in the gap, clear of
the cells on both sides. While travelling it crosses the playing week's column, covering a strip
the bar's width at any moment. That is inherent in a continuous indicator. It ignores the pointer,
so the cells stay clickable. It has no glow, because a halo
would tint the neighbouring cells, including days without contributions. The glow's scale on
active days (at most 1.24×) stays within GitHub's 3 px gap as well.

Earlier weekly builds framed the whole column with a rectangle, then used a bar that jumped from
edge to edge; the jumping bar is kept for reduced motion.

An earlier weekly build also lit every day of the column, giving empty days a faint outline. That
misrepresented the heatmap, so it was removed.

Columns are measured from cell centres, using the smallest cell size. A glowing cell is scaled
about its centre, and a re-measure on resize mid-song must not mistake it for a wider column.

**Page lifecycle.**
- One engine per page, and only one calendar plays at a time.
- When the last calendar leaves the page, the AudioContext is closed (`engine.destroy()`). The
  same happens on `pagehide`, which also covers entering the back-forward cache.
- The watcher's unmount is the single cleanup path. It stops the player, disconnects the
  ResizeObserver, cancels all cell animations and removes the playhead and controls.

**Tests.**
- Unit: Vitest and jsdom, with fakes at the browser boundary (Web Audio, `Element.animate`,
  `ResizeObserver`, layout rectangles, `matchMedia`). The integration tests drive the real
  modules through the controls.
- Live: `scripts/check-live.mjs` has 31–33 checks, run in real Firefox over WebDriver BiDi with real
  pointer input, against live GitHub.
