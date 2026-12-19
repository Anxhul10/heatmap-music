// End-to-end checks in real Firefox, against live GitHub. Loads the extension into a headless
// Firefox over WebDriver BiDi, then plays, pauses, stops, resizes, switches years and navigates
// the way a user would (real pointer clicks, so audio is allowed to start), and checks what ends
// up on the page after each step. Exits non-zero if any check fails.
//
//   node scripts/check-live.mjs [--reduced-motion] [--dark] [--full] [--package <zip>] [--screenshots <dir>]
//
// --full also plays a song to the end; --package installs a built zip instead of the source folder.
//
// Needs Firefox 138 or later on PATH (or FIREFOX=/path/to/firefox), and network access.
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXTENSION_DIR = resolve(import.meta.dirname, '..');
const LOG_PREFIX = '[contribution-music]';
const args = process.argv.slice(2);
const REDUCED_MOTION = args.includes('--reduced-motion');
const DARK = args.includes('--dark');
const PACKAGE = args.includes('--package') ? resolve(args[args.indexOf('--package') + 1]) : null;
const SCREENSHOT_DIR = args.includes('--screenshots') ? resolve(args[args.indexOf('--screenshots') + 1]) : null;
const BUSY_USER = 'torvalds';
const EMPTY_USER = 'octocat';
const SPARSE_USER = 'gaearon';
const ORGANISATION = 'mozilla';

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// ---------------------------------------------------------------- Firefox and BiDi plumbing

const startFirefox = async () => {
  const profile = await mkdtemp(join(tmpdir(), 'contribution-music-'));
  const prefs = [
    // Audio may start on a real click; nothing else is relaxed.
    'user_pref("media.autoplay.default", 1);',
    REDUCED_MOTION ? 'user_pref("ui.prefersReducedMotion", 1);' : '',
    // Pages see prefers-color-scheme: dark, which GitHub's default theme follows.
    DARK ? 'user_pref("layout.css.prefers-color-scheme.content-override", 0);' : '',
  ];

  await writeFile(join(profile, 'user.js'), prefs.join('\n'));

  const firefox = spawn(
    process.env.FIREFOX ?? 'firefox',
    ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port=0', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const url = await new Promise((done, fail) => {
    let output = '';

    firefox.stderr.on('data', (chunk) => {
      output += chunk;
      const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(output);

      if (match) {
        done(match[1]);
      }
    });
    firefox.on('exit', (code) => fail(new Error(`Firefox exited with ${code}:\n${output}`)));
  });

  return { firefox, profile, url };
};

const connect = async (url) => {
  const socket = new WebSocket(`${url}/session`);
  const pending = new Map();
  const listeners = new Set();
  let nextId = 1;

  await new Promise((done, fail) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', fail, { once: true });
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);

    if (message.id && pending.has(message.id)) {
      const { done, fail } = pending.get(message.id);

      pending.delete(message.id);

      if (message.type === 'error') {
        fail(new Error(`${message.error}: ${message.message}`));
      } else {
        done(message.result);
      }
    } else if (message.type === 'event') {
      listeners.forEach((listener) => listener(message));
    }
  });

  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = nextId;

      nextId += 1;
      pending.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });

  return { send, onEvent: (listener) => listeners.add(listener), close: () => socket.close() };
};

// ---------------------------------------------------------------- Checks

const results = [];

const check = (name, passed, detail = '') => {
  results.push({ name, passed });
  console.log(`  ${passed ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
};

// Page-side expressions. The controls' shadow root is closed, so the page sees their host, its
// data-state mirror, the playhead, and the animations on GitHub's cells.
const PAGE = {
  hosts: `(document.querySelectorAll('[data-contribution-music="controls"]').length)`,
  state: `(document.querySelector('[data-contribution-music="controls"]')?.dataset.state ?? null)`,
  disabled: `document.querySelector('[data-contribution-music="controls"]')?.dataset.disabled === 'true'`,
  styled: `(() => { const host = document.querySelector('[data-contribution-music="controls"]');
    if (!host) return false; const style = getComputedStyle(host);
    return style.marginRight === '12px' && style.visibility === 'visible'; })()`,
  playheads: `(document.querySelectorAll('[data-contribution-music="playhead"]').length)`,
  playheadX: `(() => { const p = document.querySelector('[data-contribution-music="playhead"]');
    return p ? Number(/translateX\\(([-\\d.]+)px\\)/.exec(p.style.transform)?.[1] ?? NaN) : null; })()`,
  cellAnimations: `([...document.querySelectorAll('td.ContributionCalendar-day')].reduce((n, c) => n + c.getAnimations().length, 0))`,
  scaledAnimations: `[...document.querySelectorAll('td.ContributionCalendar-day')].flatMap((c) => c.getAnimations())
    .filter((a) => a.effect?.getKeyframes().some((k) => k.transform && k.transform !== 'none')).length`,
  columnLefts: `(() => { const table = document.querySelector('table.ContributionCalendar-grid');
    const scroller = table.parentElement; const box = scroller.getBoundingClientRect();
    const origin = box.left + scroller.clientLeft - scroller.scrollLeft;
    const lefts = new Set();
    // From each cell's centre (a glowing cell is scaled about it) and its unscaled width, rounded
    // so rows that differ by float noise count as one column.
    table.querySelectorAll('td[data-date]').forEach((c) => {
      const r = c.getBoundingClientRect();
      lefts.add(Math.round((r.left + r.width / 2 - c.offsetWidth / 2 - origin) * 100) / 100);
    });
    return [...lefts].sort((a, b) => a - b); })()`,
  // The week the playhead bar is in: the column whose left edge (the middle of the gap before it)
  // the bar has most recently passed. Its days with and without contributions, which are lit, how
  // far through the week the bar is (0 at the week's edge), and the bar's own look and placement.
  playingWeek: `(() => {
    const p = document.querySelector('[data-contribution-music="playhead"]');
    const table = document.querySelector('table.ContributionCalendar-grid');
    if (!p || !table) return null;
    const bar = p.getBoundingClientRect();
    const barCentre = bar.left + bar.width / 2;
    // Each cell's own box, unscaled by any glow.
    const boxes = [...table.querySelectorAll('td[data-date]')].map((cell) => {
      const r = cell.getBoundingClientRect();
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      return { cell, left: cx - cell.offsetWidth / 2, right: cx + cell.offsetWidth / 2, top: cy - cell.offsetHeight / 2, bottom: cy + cell.offsetHeight / 2 };
    });
    const lefts = [...new Set(boxes.map(({ left }) => Math.round(left * 10) / 10))].sort((a, b) => a - b);
    const pitch = (lefts.at(-1) - lefts[0]) / (lefts.length - 1);
    const gap = pitch - boxes[0].cell.offsetWidth;
    const passed = lefts.filter((left) => left - gap / 2 <= barCentre + 0.05);
    const columnLeft = passed.length ? passed.at(-1) : lefts[0];
    const column = boxes.filter(({ left }) => Math.abs(left - columnLeft) < 0.5);
    const isLit = ({ cell }) => cell.getAnimations().length > 0;
    const active = column.filter(({ cell }) => cell.dataset.level !== '0');
    const inactive = column.filter(({ cell }) => cell.dataset.level === '0');
    return JSON.stringify({
      weeks: [...new Set(column.map(({ cell }) => cell.dataset.ix))],
      active: active.length,
      activeLit: active.filter(isLit).length,
      inactive: inactive.length,
      inactiveLit: inactive.filter(isLit).length,
      // 0 at the week's left edge, approaching 1 at the next week's.
      fraction: (barCentre - (columnLeft - gap / 2)) / pitch,
      pitch,
      x: barCentre,
      barWidth: bar.width,
      barTop: bar.top,
      barBottom: bar.bottom,
      gridTop: Math.min(...boxes.map(({ top }) => top)),
      gridBottom: Math.max(...boxes.map(({ bottom }) => bottom)),
      colour: getComputedStyle(p).backgroundColor,
      border: getComputedStyle(p).borderLeftWidth,
      shadow: getComputedStyle(p).boxShadow,
      transition: getComputedStyle(p).transitionDuration,
      // What a click on the bar would land on.
      clickTarget: (() => {
        const target = document.elementFromPoint(barCentre, bar.top + bar.height / 2);
        return target === p ? 'playhead' : target?.tagName ?? null;
      })(),
    });
  })()`,
  // Days without contributions that have any animation on them. Must always be 0.
  zeroDaysAnimated: `([...document.querySelectorAll('table.ContributionCalendar-grid td[data-level="0"]')]
    .filter((cell) => cell.getAnimations().length > 0).length)`,
  // How far the playhead bar reaches into any cell (0 when it is in a gap, as at a week's edge).
  barOverlap: `(() => {
    const p = document.querySelector('[data-contribution-music="playhead"]');
    if (!p) return null;
    const bar = p.getBoundingClientRect();
    let worst = 0;
    document.querySelectorAll('table.ContributionCalendar-grid td[data-date]').forEach((cell) => {
      // The cell's own box, unscaled by any glow.
      const r = cell.getBoundingClientRect();
      const cx = r.left + r.width / 2; const cy = r.top + r.height / 2;
      const overlapX = Math.min(cx + cell.offsetWidth / 2, bar.right) - Math.max(cx - cell.offsetWidth / 2, bar.left);
      const overlapY = Math.min(cy + cell.offsetHeight / 2, bar.bottom) - Math.max(cy - cell.offsetHeight / 2, bar.top);
      if (overlapX > 0 && overlapY > 0) worst = Math.max(worst, overlapX);
    });
    return worst;
  })()`,
  // Weeks with a glow still in progress.
  currentWeeks: `(() => {
    const table = document.querySelector('table.ContributionCalendar-grid');
    const current = [...table.querySelectorAll('td[data-date]')].filter((cell) => cell.getAnimations().some((a) => {
      const { duration } = a.effect.getComputedTiming();
      return duration > 0 && a.currentTime !== null && a.currentTime < duration;
    }));
    const weeks = [...new Set(current.map((cell) => Number(cell.dataset.ix)))].sort((a, b) => a - b);
    return JSON.stringify({ weeks });
  })()`,
  tableWidth: `document.querySelector('table.ContributionCalendar-grid')?.getBoundingClientRect().width ?? 0`,
  extracted: `(() => {
    const heading = document.querySelector('#js-contribution-activity-description');
    const days = [...document.querySelectorAll('table.ContributionCalendar-grid td[data-date]')];
    return JSON.stringify({ heading: heading ? heading.textContent.trim().replace(/\\s+/g, ' ') : null, days: days.length });
  })()`,
};

const main = async () => {
  const { firefox, profile, url } = await startFirefox();
  let bidi;

  try {
    bidi = await connect(url);
    await bidi.send('session.new', { capabilities: {} });
    await bidi.send('webExtension.install', {
      extensionData: PACKAGE ? { type: 'archivePath', path: PACKAGE } : { type: 'path', path: EXTENSION_DIR },
    });
    await bidi.send('session.subscribe', { events: ['log.entryAdded'] });

    const logs = [];

    bidi.onEvent(({ method, params }) => {
      if (method === 'log.entryAdded' && String(params.text).includes(LOG_PREFIX)) {
        logs.push(params);
      }
    });

    const { contexts } = await bidi.send('browsingContext.getTree');
    const context = contexts[0].context;

    await bidi.send('browsingContext.setViewport', { context, viewport: { width: 1280, height: 900 } });

    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await bidi.send('script.evaluate', {
        expression,
        target: { context },
        awaitPromise: true,
        resultOwnership: 'none',
      });

      if (exceptionDetails) {
        throw new Error(`Page script failed: ${exceptionDetails.text}`);
      }

      const unwrap = (value) => {
        if (value.type === 'array') {
          return value.value.map(unwrap);
        }
        return value.value ?? null;
      };

      return unwrap(result);
    };

    const waitFor = async (expression, timeoutMs = 10000) => {
      const deadline = Date.now() + timeoutMs;

      while (Date.now() < deadline) {
        const value = await evaluate(expression);

        if (value) {
          return value;
        }
        await sleep(100);
      }

      return evaluate(expression);
    };

    const navigate = async (path) => {
      logs.length = 0;
      await bidi.send('browsingContext.navigate', { context, url: `https://github.com/${path}`, wait: 'complete' });
    };

    // Clicks the controls' nth button (0 = play/pause, 1 = stop), with a real pointer.
    const clickControl = async (index) => {
      // Scrolled instantly, then measured a frame later, so the click can't land mid-scroll.
      const point = await evaluate(`(async () => {
        const host = document.querySelector('[data-contribution-music="controls"]');
        host.scrollIntoView({ block: 'center', behavior: 'instant' });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const box = host.getBoundingClientRect();
        return JSON.stringify({ x: Math.round(box.left + 12 + ${index} * 26), y: Math.round(box.top + box.height / 2) });
      })()`);
      const { x, y } = JSON.parse(point);

      await bidi.send('input.performActions', {
        context,
        actions: [
          {
            type: 'pointer',
            id: 'mouse',
            parameters: { pointerType: 'mouse' },
            actions: [
              { type: 'pointerMove', x, y, origin: 'viewport' },
              { type: 'pointerDown', button: 0 },
              { type: 'pointerUp', button: 0 },
            ],
          },
        ],
      });
      await bidi.send('input.releaseActions', { context });
    };

    const screenshot = async (name) => {
      if (!SCREENSHOT_DIR) {
        return;
      }

      const box = JSON.parse(
        await evaluate(`(() => {
          const area = document.querySelector('.js-yearly-contributions');
          area.scrollIntoView({ block: 'center', behavior: 'instant' });
          const r = area.getBoundingClientRect();
          return JSON.stringify({ x: r.left - 8, y: r.top - 8, width: r.width + 16, height: Math.min(r.height, 260) + 16 });
        })()`),
      );
      const { data } = await bidi.send('browsingContext.captureScreenshot', { context, clip: { type: 'box', ...box } });

      await mkdir(SCREENSHOT_DIR, { recursive: true });
      await writeFile(join(SCREENSHOT_DIR, `${name}.png`), Buffer.from(data, 'base64'));
    };

    const problems = () => logs.filter(({ level }) => level === 'error' || level === 'warn').map(({ text }) => text);

    console.log(`Firefox, ${PACKAGE ? `package ${PACKAGE}` : 'source folder'}${REDUCED_MOTION ? ', reduced motion' : ''}${DARK ? ', dark theme' : ''}`);

    // ------------------------------------------------------------ An organisation: no calendar
    console.log(`\ngithub.com/${ORGANISATION}`);
    await navigate(ORGANISATION);
    await sleep(3000);
    check('adds nothing to a page without a calendar', (await evaluate(PAGE.hosts)) === 0);

    // ------------------------------------------------------------ An empty profile
    console.log(`\ngithub.com/${EMPTY_USER}`);
    await navigate(EMPTY_USER);
    await waitFor(`${PAGE.hosts} === 1`);
    check('adds a player to an empty calendar', (await evaluate(PAGE.hosts)) === 1);
    check('disables play when there is nothing to play', await evaluate(PAGE.disabled));
    await clickControl(0);
    await sleep(500);
    check('ignores clicks on the disabled play button', (await evaluate(PAGE.state)) === 'idle');

    // ------------------------------------------------------------ A sparse profile
    // Weeks here mix days with and without contributions, and some are empty, so it shows whether
    // empty days are left alone.
    console.log(`\ngithub.com/${SPARSE_USER}`);
    await navigate(SPARSE_USER);
    await waitFor(`${PAGE.hosts} === 1`);
    await clickControl(0);
    await waitFor(`${PAGE.state} === 'playing'`, 5000);

    const samples = [];
    let mixed = null;

    // At least six seconds of samples (several weeks, empty ones included), then the next mixed week.
    for (let sample = 0; sample < 300 && !mixed; sample += 1) {
      const playingNow = JSON.parse(await evaluate(PAGE.playingWeek));
      const zeroNow = await evaluate(PAGE.zeroDaysAnimated);

      if (!playingNow) {
        break;
      }

      samples.push({ ...playingNow, zeroNow });
      // Far enough into a mixed week that the playhead isn't about to move on.
      if (samples.length >= 60 && playingNow.active > 0 && playingNow.inactive > 0 && samples.at(-2)?.weeks[0] === playingNow.weeks[0]) {
        mixed = playingNow;
      }
      await sleep(100);
    }

    if (mixed) {
      await clickControl(0);
      await waitFor(`${PAGE.state} === 'paused'`, 3000);
      await sleep(200);
      await screenshot(`sparse${REDUCED_MOTION ? '-reduced-motion' : ''}${DARK ? '-dark' : ''}`);
      mixed = JSON.parse(await evaluate(PAGE.playingWeek));
    }

    const emptyWeekSamples = samples.filter(({ active }) => active === 0);
    check(
      'never animates an empty day, sampled through the song',
      samples.every(({ zeroNow, inactiveLit }) => zeroNow === 0 && inactiveLit === 0),
      `${samples.length} samples, worst ${Math.max(...samples.map(({ zeroNow }) => zeroNow))} empty days animated`,
    );
    check(
      "lights exactly the active days of a week that mixes active and empty days",
      Boolean(mixed) && mixed.activeLit === mixed.active && mixed.inactiveLit === 0,
      mixed ? `week ${mixed.weeks[0]}: ${mixed.activeLit}/${mixed.active} active lit, ${mixed.inactiveLit}/${mixed.inactive} empty lit` : 'no mixed week found',
    );
    check(
      'lights nothing in weeks without contributions',
      emptyWeekSamples.length > 0 && emptyWeekSamples.every(({ activeLit, inactiveLit }) => activeLit === 0 && inactiveLit === 0),
      `${emptyWeekSamples.length} samples in empty weeks`,
    );
    if (REDUCED_MOTION) {
      check('keeps the playhead bar off the cells on this calendar too', (await evaluate(PAGE.barOverlap)) === 0);
    }
    await clickControl(1);
    await waitFor(`${PAGE.state} === 'idle'`, 3000);
    await sleep(200);
    check('restores the sparse calendar when stopped', (await evaluate(`${PAGE.playheads} + ${PAGE.cellAnimations}`)) === 0);

    // ------------------------------------------------------------ A busy profile
    console.log(`\ngithub.com/${BUSY_USER}`);
    await navigate(BUSY_USER);
    await waitFor(`${PAGE.hosts} === 1`);
    check('adds one player beside the legend', (await evaluate(PAGE.hosts)) === 1);
    check('loads the extension stylesheet despite the page CSP', await waitFor(PAGE.styled, 5000));
    check('logs no warnings or errors', problems().length === 0, problems().join(' | '));
    await screenshot(DARK ? 'idle-dark' : 'idle');

    const clickedAt = Date.now();
    await clickControl(0);
    const started = (await waitFor(`${PAGE.state} === 'playing'`, 15000)) === true;
    check('plays on a real click', started, `${started ? 'started' : 'still'} ${await evaluate(PAGE.state)} after ${Date.now() - clickedAt} ms`);
    check('shows the playhead', (await evaluate(PAGE.playheads)) === 1);
    await sleep(2500);

    const x1 = await evaluate(PAGE.playheadX);
    // Sampled through two seconds of playback, across several week changes.
    let zeroDaysTouched = 0;
    const travel = [];
    for (let sample = 0; sample < 40; sample += 1) {
      zeroDaysTouched = Math.max(zeroDaysTouched, await evaluate(PAGE.zeroDaysAnimated));
      travel.push(JSON.parse(await evaluate(PAGE.playingWeek)));
      await sleep(50);
    }
    const x2 = await evaluate(PAGE.playheadX);
    check('never animates a day without contributions', zeroDaysTouched === 0, `${zeroDaysTouched} zero-contribution days animated`);

    const steps = travel.slice(1).map((sample, index) => sample.x - travel[index].x);
    const pitchNow = travel[0].pitch;
    if (REDUCED_MOTION) {
      check(
        "keeps the bar on each week's left edge, jumping from week to week",
        travel.every(({ fraction }) => Math.abs(fraction) < 0.02),
        `fractions ${Math.min(...travel.map(({ fraction }) => fraction)).toFixed(3)}–${Math.max(...travel.map(({ fraction }) => fraction)).toFixed(3)}`,
      );
    } else {
      check(
        'moves the bar smoothly through each week, never backwards or by a whole week at once',
        travel.some(({ fraction }) => fraction > 0.15 && fraction < 0.85)
          && steps.every((step) => step >= -0.01 && step < 0.6 * pitchNow),
        `largest step ${Math.max(...steps).toFixed(2)} px of a ${pitchNow.toFixed(2)} px week; mid-week samples ${travel.filter(({ fraction }) => fraction > 0.15 && fraction < 0.85).length}/${travel.length}`,
      );
    }

    check('moves the playhead across the calendar', x2 > x1, `${x1?.toFixed(1)} → ${x2?.toFixed(1)}`);
    check('animates the cells as their notes play', (await evaluate(PAGE.cellAnimations)) > 0);

    if (REDUCED_MOTION) {
      check('neither scales nor sweeps the cells', (await evaluate(PAGE.scaledAnimations)) === 0);
    } else {
      check('glows the cells', (await evaluate(PAGE.scaledAnimations)) > 0);
    }


    // Pause and resume.
    await clickControl(0);
    check('pauses', (await waitFor(`${PAGE.state} === 'paused'`, 3000)) === true);
    // Taken while paused, so the screenshot shows a settled moment.
    await sleep(200);
    await screenshot(`playing${REDUCED_MOTION ? '-reduced-motion' : ''}${DARK ? '-dark' : ''}`);
    const pausedAt = await evaluate(PAGE.playheadX);
    const playing = JSON.parse(await evaluate(PAGE.playingWeek));
    check(
      "lights exactly the playing week's days with contributions, and none of its other days",
      playing.weeks.length === 1 && playing.activeLit === playing.active && playing.inactiveLit === 0,
      `week ${playing.weeks.join(',')}: ${playing.activeLit}/${playing.active} active days lit, ${playing.inactiveLit}/${playing.inactive} empty days lit`,
    );
    const current = JSON.parse(await evaluate(PAGE.currentWeeks));
    const playingWeek = Number(playing.weeks[0]);
    check(
      'lights no week but the one that is playing now',
      current.weeks.length === 0 ? playing.active === 0 : current.weeks.length === 1 && current.weeks[0] === playingWeek,
      JSON.stringify({ ...current, playingWeek }),
    );
    const [red, green, blue] = (playing.colour.match(/[\d.]+/g) ?? []).map(Number);
    check(
      'shows a thin purple bar, with no frame or glow',
      playing.barWidth > 0 && playing.barWidth <= 2 && blue > green && red > green && playing.border === '0px' && playing.shadow === 'none',
      `${playing.barWidth.toFixed(2)} px, ${playing.colour}, border ${playing.border}, shadow ${playing.shadow}`,
    );
    check(
      'keeps the bar spanning the seven rows',
      Math.abs(playing.barTop - playing.gridTop) < 0.5 && Math.abs(playing.barBottom - playing.gridBottom) < 0.5,
      `bar ${playing.barTop.toFixed(1)}–${playing.barBottom.toFixed(1)}, rows ${playing.gridTop.toFixed(1)}–${playing.gridBottom.toFixed(1)}`,
    );
    check(
      REDUCED_MOTION ? "puts the bar at the playing week's left edge" : "puts the bar between the playing week's left edge and the next week's",
      REDUCED_MOTION ? Math.abs(playing.fraction) < 0.02 : playing.fraction > -0.02 && playing.fraction < 1,
      `${(playing.fraction * 100).toFixed(1)}% through week ${playing.weeks[0]}`,
    );
    check('has no CSS transition, so it follows the audio clock exactly', playing.transition === '0s', playing.transition);
    check('lets clicks through to the calendar', playing.clickTarget !== 'playhead', `a click lands on ${playing.clickTarget}`);
    if (REDUCED_MOTION) {
      // Resting on a week's edge, the bar is in the gap, clear of every cell.
      check('keeps the bar off the cells at the week edge', (await evaluate(PAGE.barOverlap)) === 0);
    }
    await sleep(1200);
    check('holds the playhead while paused', (await evaluate(PAGE.playheadX)) === pausedAt);
    await clickControl(0);
    check('resumes', (await waitFor(`${PAGE.state} === 'playing'`, 3000)) === true);
    // Longer than a week lasts, so the next week has started.
    await sleep(1500);
    check('moves on from where it paused', (await evaluate(PAGE.playheadX)) > pausedAt);

    // Resizing mid-song keeps the playhead on the calendar.
    await bidi.send('browsingContext.setViewport', { context, viewport: { width: 700, height: 900 } });
    await sleep(800);
    const resizedLefts = await evaluate(PAGE.columnLefts);
    const xResized = await evaluate(PAGE.playheadX);
    check(
      'keeps the playhead on the calendar after a resize',
      xResized >= resizedLefts[0] - 4 && xResized <= resizedLefts.at(-1) + 20,
      `x=${xResized?.toFixed(1)}, columns ${resizedLefts[0]?.toFixed(1)}–${resizedLefts.at(-1)?.toFixed(1)}`,
    );
    await bidi.send('browsingContext.setViewport', { context, viewport: { width: 1280, height: 900 } });
    await sleep(300);

    // Stop.
    await clickControl(1);
    check('stops', (await waitFor(`${PAGE.state} === 'idle'`, 3000)) === true);
    await sleep(300);
    check('removes the playhead when stopped', (await evaluate(PAGE.playheads)) === 0);
    check('restores every cell when stopped', (await evaluate(PAGE.cellAnimations)) === 0);

    // Repeated play and stop.
    for (let round = 0; round < 4; round += 1) {
      await clickControl(0);
      await sleep(250);
      await clickControl(1);
      await sleep(150);
    }
    await sleep(400);
    check(
      'is left clean by rapid play and stop',
      (await evaluate(`${PAGE.state} === 'idle' && ${PAGE.playheads} === 0 && ${PAGE.cellAnimations} === 0 && ${PAGE.hosts} === 1`)) === true,
    );

    // Switching years mid-song replaces the calendar in place.
    await clickControl(0);
    await waitFor(`${PAGE.state} === 'playing'`, 3000);
    await sleep(1000);
    await evaluate(`window.__sameDocument = true; [...document.querySelectorAll('a.js-year-link')][1].click(); true`);
    await waitFor(`document.querySelector('#js-contribution-activity-description')?.textContent.includes(' in 20')`, 10000);
    await sleep(1500);
    check('switches years without a page load', (await evaluate('window.__sameDocument === true')) === true);
    check(
      'replaces the player with one for the new year, idle',
      (await evaluate(`${PAGE.hosts} === 1 && ${PAGE.state} === 'idle'`)) === true,
    );
    check('leaves no playhead or lit cells from the old year', (await evaluate(`${PAGE.playheads} + ${PAGE.cellAnimations}`)) === 0);

    // Navigating away mid-song, then back.
    await navigate(BUSY_USER);
    await waitFor(`${PAGE.hosts} === 1`);
    await clickControl(0);
    await waitFor(`${PAGE.state} === 'playing'`, 3000);
    await sleep(800);
    await evaluate(`window.__sameDocument = true;
      document.querySelector('a[href$="?tab=repositories"]').click(); true`);
    await waitFor(`location.search.includes('tab=repositories') && !document.querySelector('table.ContributionCalendar-grid')`, 10000);
    await sleep(800);
    const softNavigation = (await evaluate('window.__sameDocument === true')) === true;
    check(
      `leaves nothing behind after navigating away mid-song (${softNavigation ? 'in-page navigation' : 'full page load'})`,
      (await evaluate(`${PAGE.hosts} + ${PAGE.playheads}`)) === 0,
    );

    await bidi.send('browsingContext.traverseHistory', { context, delta: -1 });
    await waitFor(`${PAGE.hosts} >= 1`, 10000);
    await sleep(1500);
    check(
      'comes back with exactly one idle player',
      (await evaluate(`${PAGE.hosts} === 1 && ${PAGE.state} === 'idle' && ${PAGE.playheads} === 0`)) === true,
      `hosts=${await evaluate(PAGE.hosts)}, state=${await evaluate(PAGE.state)}`,
    );
    await clickControl(0);
    check('plays again after coming back', (await waitFor(`${PAGE.state} === 'playing'`, 3000)) === true);
    await clickControl(1);

    // A full page load away mid-song, then back (possibly from the back-forward cache).
    await clickControl(0);
    await waitFor(`${PAGE.state} === 'playing'`, 3000);
    await sleep(500);
    await navigate(EMPTY_USER);
    await waitFor(`${PAGE.hosts} === 1`);
    await bidi.send('browsingContext.traverseHistory', { context, delta: -1 });
    await waitFor(`location.pathname === '/${BUSY_USER}' && ${PAGE.hosts} >= 1`, 10000);
    await sleep(1500);
    check(
      'comes back from a full page load with one idle player and a clean calendar',
      (await evaluate(`${PAGE.hosts} === 1 && ${PAGE.state} === 'idle' && ${PAGE.playheads} === 0 && ${PAGE.cellAnimations} === 0`)) === true,
      `hosts=${await evaluate(PAGE.hosts)}, state=${await evaluate(PAGE.state)}, playheads=${await evaluate(PAGE.playheads)}`,
    );
    await clickControl(0);
    check('plays again after coming back from a full page load', (await waitFor(`${PAGE.state} === 'playing'`, 3000)) === true);
    await clickControl(1);
    await waitFor(`${PAGE.state} === 'idle'`, 3000);

    // Extraction against the page itself.
    const extracted = JSON.parse(await evaluate(PAGE.extracted));
    const found = logs.find(({ text }) => text.includes('Found a contribution calendar'));
    check('reads the calendar the page shows', Boolean(found) && extracted.days > 0, extracted.heading ?? '');

    // A song played to the end goes back to idle and restores the calendar.
    if (args.includes('--full')) {
      await clickControl(0);
      await waitFor(`${PAGE.state} === 'playing'`, 3000);
      check('plays to the end', (await waitFor(`${PAGE.state} === 'idle'`, 90000)) === true);
      await sleep(2600);
      check('puts the calendar back afterwards', (await evaluate(`${PAGE.playheads} + ${PAGE.cellAnimations}`)) === 0);
    }

    check('logged no warnings or errors throughout', problems().length === 0, problems().join(' | '));
  } finally {
    bidi?.close();
    firefox.kill();
    await sleep(500);
    await rm(profile, { recursive: true, force: true });
  }

  const failed = results.filter(({ passed }) => !passed);

  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  process.exitCode = failed.length ? 1 : 0;
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
