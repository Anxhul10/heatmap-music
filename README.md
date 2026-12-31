# GitHub Contribution Music

A Firefox extension that plays a GitHub profile's contribution calendar as music, right on the
calendar. Press play beside the legend: each week becomes a chord of its seven days, a thin purple
bar moves from week to week, and the week's days with contributions light up as its chord sounds.
Days without contributions are never touched.

![The player paused mid-song on a sparse calendar: the purple bar is crossing a week in February, its two active days are lit, and its five empty days look exactly as GitHub draws them](docs/screenshots/sparse.png)

![The same calendar in GitHub's dark theme](docs/screenshots/sparse-dark.png)

Inspired by GitLab's Contribution Music Easter egg. This is an independent implementation for
GitHub; no GitLab code is used.

## Features

- **A player that looks like part of GitHub**: play/pause, stop, elapsed time and volume, sized
  to sit beside the calendar legend. It takes its colours from GitHub's theme variables, so it
  follows GitHub's themes (light and dark are checked).
- **Music from the actual data**: one chord per week, with a note for each active day, in a
  pentatonic scale, so the notes never clash. Busier days are louder, longer and brighter; quiet
  days add no note, and a week with no activity is a silent beat.
  The key, scale and tempo come from the calendar itself, and the same calendar always gives the
  same song.
- **Synchronized visuals**: the playhead, a thin purple bar, works like a music player's progress
  indicator. It travels smoothly across each week, from that week's left edge to the next, and
  reaches each week's edge just as its chord starts. Its position comes from the audio clock on
  every frame, so it holds still while paused. Only the playing week's days with contributions
  glow, busier days more strongly. Days without contributions are never animated. As the bar
  crosses a week it passes over a thin strip of that week's cells, but it ignores the mouse, so
  the cells stay clickable. When the next week starts, the previous week goes back to normal; a
  week without contributions lights nothing.
- **Respects your settings**: with *reduce motion* turned on, the bar doesn't travel. It jumps to
  each week's left edge, where it sits in the gap between columns, and active days only brighten,
  with no scaling. The controls are real buttons and a slider, with labels, visible focus
  outlines and spoken status updates ("Playing", "Paused", "Stopped").
- **Private**: it reads the calendar already on the page. No account, no token, no network
  requests, no data collection, and no permission beyond running on `github.com`.

## Install (temporary, for testing)

Requires Firefox 142 or later.

1. Get the code: clone this repository, or unzip a release build.
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and choose `manifest.json` in the extension folder (or the
   built `.zip`).
4. Open a GitHub profile, for example `https://github.com/torvalds`, and press ▶ beside the
   calendar's "Less … More" legend.

Temporary add-ons are removed when Firefox restarts. In Firefox's MV3 implementation, access to
sites can be withdrawn in the add-on's permissions. If no player appears, check that the add-on
may run on `github.com` (Extensions → GitHub Contribution Music → Permissions).

## How the music is made

The song walks the calendar column by column. Each week is one step of the song: its seven days
sound together as one chord, then the song moves on to the next week. A song has exactly one step
per calendar column:

| Calendar | Music |
|---|---|
| Week (column) | One step: a chord of its active days, held for the length of the step |
| Weekday (row) | The day's chord tone: rows are two pentatonic scale steps apart, with Sunday (the top row) highest |
| Activity level / exact count | Loudness, note length, and timbre (a soft marimba mallet for levels 1–2, a harder, brighter one for 3–4). Exact counts, when available, separate days that share a level. A week's notes are balanced, so a full week isn't louder than a sparse one |
| A week's total | Raises the whole chord by up to two scale steps |
| Every four weeks | A bar, with a soft bass note on a fixed progression if the bar has any activity |
| Inactive days, padding | No note. A week with no activity is a silent step that still takes its time, so the timing matches the calendar |
| Share of active days | Scale (minor → suspended → major pentatonic) and tempo (2.6–3.8 weeks per second, so a year lasts 14–20 s) |
| Where the activity fell | Key |

Exact counts come from the calendar's tooltips. They are used only when every day's count can be
read, agrees with its colour level, and adds up to the total in the heading. Otherwise the levels
are used, rather than guessing.

## Architecture

```
src/
  content/   GitHub integration
    loader.js            classic content script; imports main.js (MV3 has no module content scripts)
    main.js              page lifecycle: one audio engine, one player per calendar, pagehide
    calendar-watcher.js  mounts and unmounts a player as calendars come and go
    github-calendar.js   every GitHub selector lives here; reads and validates the calendar
    calendar-player.js   wires song, player, visualizer and controls for one calendar
  music/     no DOM
    music-theory.js      scales and pitch arithmetic
    music-generator.js   calendar → song (deterministic)
    audio-engine.js      Web Audio synth: voices, sessions, volume, unlock
    player.js            scheduling on the audio clock; play, pause, resume, stop
  visualizer/  draws, never makes music
    geometry.js          unrounded column measurement
    playhead.js          the one element added over the calendar: a purple progress bar
    cell-effects.js      Web Animations on GitHub's cells, all cancellable
    calendar-visualizer.js
  ui/        controls.js + styles.css (shadow DOM, extension-owned stylesheet)
  platform/  extension.js: the only use of the WebExtension API
```

Design notes, GitHub's calendar markup, and the decisions behind them are in
[docs/architecture.md](docs/architecture.md).

## Development

```sh
npm install
npm test             # unit tests (Vitest + jsdom, faked Web Audio and animations)
npm run check:live   # end-to-end checks in headless Firefox against live GitHub
npm run lint:ext     # web-ext lint
npm run build        # web-ext-artifacts/github_contribution_music-<version>.zip
npm start            # opens Firefox with the extension loaded (web-ext run)
```

Other tools:

- `node scripts/check-live.mjs [--full] [--reduced-motion] [--dark] [--package <zip>] [--screenshots <dir>]`
  runs the live checks with options: play a song to the end, emulate reduced motion or the dark
  theme, test a built zip, and save screenshots.
- `npm run render -- tests/fixtures/last-year.html song.wav` renders a calendar's song to a WAV
  file with Firefox's Web Audio, and reports its peak level.
- `node scripts/capture-fixture.mjs <user> <file> [from to]` saves a real calendar as a test
  fixture, with tracking attributes removed and the username replaced.

The live checks need Firefox 138 or later on `PATH` (or set `FIREFOX`) and network access. They
drive Firefox through WebDriver BiDi with real pointer clicks.

### Add-on ID

`manifest.json` ships with the placeholder ID `github-contribution-music@heatmap-music`.
Choose a permanent ID before the first submission to addons.mozilla.org; it can't change
afterwards:

```sh
npm run set-addon-id -- your-addon@your-domain.example
```

## Verified

Checked on 2026-12-19:

- **Firefox 161** (Linux, headless): every live check passes, from both the source folder and the
  built zip, in light and dark themes and with reduced motion. That covers playing, pausing,
  resuming, stopping, rapid repeated clicks, resizing mid-song, switching years mid-song,
  navigating away mid-song (in-page and full page loads, then back), empty profiles, and
  organisation pages.
- **Unit tests** cover the calendar adapter, watcher, music generator, audio engine, player,
  geometry, cell effects, visualizer, controls and their integration.
- **Other browsers**: not tested. Chrome isn't supported yet, though only `src/platform/` and the
  manifest should need to change.

## Known limitations

- **GitHub's markup is undocumented.** If it changes, the calendar adapter refuses the calendar
  and logs one console warning instead of guessing; the player then doesn't appear until the
  adapter is updated.
- **Exact counts come from English tooltip text.** If GitHub localizes it, the music falls back to
  activity levels, which still make a full song.
- **The volume is per page.** It isn't remembered between visits, because that would need the
  `storage` permission.
- **Animations in background tabs.** Audio keeps playing in a background tab, but Firefox stops
  animation frames there, so cells that played meanwhile aren't lit when you come back. For the
  same reason, a song that ends in the background only resets its controls when you return.
- **Snapshots.** When GitHub restores a page from its snapshot cache, the player is rebuilt idle.
  A song that was playing doesn't resume.
- **The `web-ext lint` warning.** The one remaining warning (`UNSAFE_VAR_ASSIGNMENT` in
  `src/content/loader.js`) is for `import(runtime.getURL(...))` with a constant path. A literal
  relative import doesn't resolve to the extension in Firefox content scripts.

## License

MIT
