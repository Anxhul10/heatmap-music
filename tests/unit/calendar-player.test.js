import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_CONTRIBUTIONS, mountCalendarPlayer } from '../../src/content/calendar-player.js';
import { CALENDAR_SELECTOR, readCalendar } from '../../src/content/github-calendar.js';
import { createAudioEngine } from '../../src/music/audio-engine.js';
import { calendarHtml, day, loadFixture } from '../helpers/calendar-html.js';
import { createFakeAudio, createManualTimers } from '../helpers/fake-audio.js';
import {
  createFakeResizeObserver,
  installFakeAnimations,
  layOutCalendar,
  mockReducedMotion,
  openShadowRoots,
} from '../helpers/fake-dom.js';

// The whole player on a real calendar: song, audio (faked at the Web Audio boundary), visuals and
// controls, driven through the controls the way a user would.
describe('mountCalendarPlayer', () => {
  let audio;
  let engine;
  let timers;
  let animations;
  let resize;
  let player;
  let table;
  let cells;
  let calendar;

  const host = () => document.querySelector('[data-contribution-music="controls"]');
  const button = (name) => host().shadowRoot.querySelector(`.${name}`);
  const playhead = () => document.querySelector('[data-contribution-music="playhead"]');
  const context = () => audio.instances[0];
  const settle = () => vi.advanceTimersByTimeAsync(0);

  // Runs the song on, frame by frame, as the browser would.
  const playFor = (seconds, frameSeconds = 0.05) => {
    const end = context().currentTime + seconds;

    while (context().currentTime < end) {
      context().currentTime = Math.min(context().currentTime + frameSeconds, end);
      timers.runIntervals();
      timers.runFrames();
    }
  };

  const mount = (html = loadFixture('last-year.html')) => {
    document.body.innerHTML = html;
    table = document.querySelector(CALENDAR_SELECTOR);
    ({ calendar, cells } = readCalendar(table));
    layOutCalendar(table.parentElement, cells);
    player = mountCalendarPlayer({
      table,
      calendar,
      cells,
      engine,
      timers,
      ResizeObserverClass: resize.ResizeObserverClass,
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    openShadowRoots();
    mockReducedMotion(false);
    audio = createFakeAudio();
    engine = createAudioEngine({ AudioContextClass: audio.AudioContextClass });
    timers = createManualTimers();
    animations = installFakeAnimations();
    resize = createFakeResizeObserver();
  });

  afterEach(() => {
    player?.destroy();
    player = null;
    vi.useRealTimers();
  });

  describe('on a real calendar', () => {
    beforeEach(() => mount());

    it('adds its controls at the start of the legend', () => {
      const legend = document.getElementById('contribution-graph-legend-level-0').parentElement;

      expect(legend.firstElementChild).toBe(host());
      expect(host().dataset.state).toBe('idle');
    });

    describe('when a day is clicked', () => {
      const dayWhere = (test) => {
        for (let w = 0; w < cells.length; w += 1) {
          for (let d = 0; d < 7; d += 1) {
            if (cells[w][d] && test(calendar.weeks[w][d])) {
              return { week: w, weekday: d, cell: cells[w][d] };
            }
          }
        }

        throw new Error('No such day in the fixture.');
      };
      const noteOf = ({ week, weekday }) => player.song.notes.find((n) => n.week === week && n.weekday === weekday);
      const click = async (cell) => {
        cell.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await settle();
      };

      it("plays that day's note on its own, and lights the cell, without starting the song", async () => {
        const day = dayWhere(({ count }) => count > 0);

        await click(day.cell);

        const frequencies = context().oscillators().map(({ frequency }) => frequency.value);
        expect(frequencies[0]).toBeCloseTo(noteOf(day).frequency);
        expect(animations.inEffectOn(day.cell)).toHaveLength(1);
        expect(player.state).toBe('idle');
      });

      it('plays busier days with the brighter voice', async () => {
        const quiet = dayWhere(({ level }) => level === 1);
        const busy = dayWhere(({ level }) => level === 4);

        await click(quiet.cell);
        const quietCount = context().oscillators().length;
        await click(busy.cell);

        expect(quietCount).toBe(2);
        expect(context().oscillators().length - quietCount).toBe(3);
      });

      it('plays nothing for a day without contributions', async () => {
        await click(dayWhere(({ count }) => count === 0).cell);

        expect(audio.instances.length === 0 || context().oscillators().length === 0).toBe(true);
        expect(animations.inEffect()).toHaveLength(0);
      });

      it('stops listening once destroyed', async () => {
        const day = dayWhere(({ count }) => count > 0);

        player.destroy();
        player = null;
        await click(day.cell);

        expect(audio.instances).toHaveLength(0);
      });
    });

    describe('when play is clicked', () => {
      beforeEach(async () => {
        button('toggle').click();
        await settle();
      });

      it('starts the music and shows the playhead', () => {
        expect(player.state).toBe('playing');
        expect(host().dataset.state).toBe('playing');
        expect(playhead()).not.toBeNull();
        expect(context().oscillators().length).toBeGreaterThan(0);
      });

      const activeCellsOf = (week) => cells[week].filter((cell, d) => cell && calendar.weeks[week][d].count > 0);
      const zeroCells = () => cells.flatMap((week, w) => week.filter((cell, d) => cell && calendar.weeks[w][d].count === 0));
      const everAnimated = () => new Set(animations.animations.map(({ element }) => element));
      const litNow = () => new Set(animations.inEffect().map(({ element }) => element));

      it("lights each week's days with contributions together, as its chord sounds, and only those", () => {
        const secondsPerWeek = 1 / player.song.weeksPerSecond;

        playFor(0.1 + 2.5 * secondsPerWeek);

        // Week 2 is playing: exactly its active days are lit.
        expect(litNow()).toEqual(new Set(activeCellsOf(2)));
        // Weeks 0–2 have played; nothing later has been touched.
        [0, 1, 2].forEach((week) => activeCellsOf(week).forEach((cell) => expect(everAnimated().has(cell)).toBe(true)));
        cells.slice(3).flat().forEach((cell) => expect(everAnimated().has(cell)).toBe(false));
      });

      it('never touches a day without contributions, all song long', () => {
        playFor(player.song.durationSeconds + 0.3);

        expect(zeroCells().length).toBeGreaterThan(0);
        zeroCells().forEach((cell) => expect(everAnimated().has(cell)).toBe(false));
      });

      it('moves to the next week only when the audio does', () => {
        const secondsPerWeek = 1 / player.song.weeksPerSecond;

        playFor(0.1 + secondsPerWeek - 0.06);
        expect(litNow()).toEqual(new Set(activeCellsOf(0)));

        playFor(0.1);
        expect(litNow()).toEqual(new Set(activeCellsOf(1)));
      });

      it('moves the playhead continuously with the audio clock, within each week', async () => {
        const x = () => Number(/translateX\(([-\d.]+)px\)/.exec(playhead().style.transform)[1]);
        const secondsPerWeek = 1 / player.song.weeksPerSecond;

        playFor(0.1 + 0.25 * secondsPerWeek);
        const quarterWay = x();
        playFor(0.25 * secondsPerWeek);
        const halfWay = x();

        expect(halfWay).toBeGreaterThan(quarterWay);

        // Frozen while paused, with the audio clock.
        button('toggle').click();
        await settle();
        const pausedAt = x();
        timers.runFrames();
        expect(x()).toBe(pausedAt);
      });

      it('pauses everything together, and resumes', async () => {
        playFor(0.5);
        button('toggle').click();
        await settle();

        expect(player.state).toBe('paused');
        expect(context().state).toBe('suspended');
        expect(animations.inEffect().filter(({ playState }) => playState === 'running')).toHaveLength(0);
        // The playing week's active days stay lit, frozen, while paused.
        const pausedLit = litNow();
        expect(pausedLit.size).toBeGreaterThan(0);

        button('toggle').click();
        await settle();
        expect(player.state).toBe('playing');
        expect(context().state).toBe('running');
        expect(litNow()).toEqual(pausedLit);
      });

      it('stops and restores the calendar', async () => {
        playFor(1);
        button('stop').click();
        await settle();

        expect(player.state).toBe('idle');
        expect(playhead()).toBeNull();
        expect(animations.inEffect()).toHaveLength(0);
        expect(resize.instances.every(({ isDisconnected }) => isDisconnected)).toBe(true);
        expect(timers.intervalCount + timers.frameCount).toBe(0);
      });

      it('plays to the end, then puts the calendar back as it was', () => {
        playFor(player.song.durationSeconds + 0.3);

        expect(player.state).toBe('idle');
        expect(playhead()).toBeNull();
        expect(animations.inEffect()).toHaveLength(0);
      });

      it('takes everything down when destroyed mid-song', () => {
        playFor(1);
        player.destroy();
        player = null;

        expect(host()).toBeNull();
        expect(playhead()).toBeNull();
        expect(animations.inEffect()).toHaveLength(0);
        expect(timers.intervalCount + timers.frameCount).toBe(0);
        expect(context().oscillators().every(({ stopTime }) => stopTime <= context().currentTime + 0.1)).toBe(true);
      });
    });

    it('survives repeated play and stop clicks', async () => {
      for (let round = 0; round < 5; round += 1) {
        button('toggle').click();
        await settle();
        playFor(0.2);
        button('stop').click();
        await settle();
      }

      expect(player.state).toBe('idle');
      expect(document.querySelectorAll('[data-contribution-music]')).toHaveLength(1);
      expect(animations.inEffect()).toHaveLength(0);
      expect(audio.instances).toHaveLength(1);
    });

    it('changes the volume', () => {
      const slider = host().shadowRoot.querySelector('input[type="range"]');

      slider.value = '30';
      slider.dispatchEvent(new Event('input'));

      expect(engine.volume).toBe(0.3);
    });
  });

  it('uses reduced motion when the user prefers it', async () => {
    mockReducedMotion(true);
    mount();
    button('toggle').click();
    await settle();
    playFor(1);

    expect(animations.animations.length).toBeGreaterThan(0);
    animations.animations.forEach(({ keyframes }) => keyframes.forEach((keyframe) => expect(keyframe).not.toHaveProperty('transform')));
  });

  it('disables play on a calendar without contributions', async () => {
    mount(calendarHtml({ start: '2026-11-01', days: Array.from({ length: 21 }, () => day(0)) }));
    button('toggle').click();
    await settle();

    expect(button('toggle').disabled).toBe(true);
    expect(button('toggle').title).toBe(NO_CONTRIBUTIONS);
    expect(player.state).toBe('idle');
    expect(audio.instances).toHaveLength(0);
  });

  it('says so when the browser blocks audio', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    audio = createFakeAudio({ allowResume: false });
    engine = createAudioEngine({ AudioContextClass: audio.AudioContextClass });
    mount();
    button('toggle').click();
    await settle();

    expect(player.state).toBe('idle');
    expect(host().shadowRoot.querySelector('.message').textContent).toMatch(/blocked/);
    expect(playhead()).toBeNull();
  });

  it('removes dead copies of its elements restored from a page snapshot', () => {
    document.body.innerHTML = loadFixture('last-year.html');
    const legend = document.getElementById('contribution-graph-legend-level-0').parentElement;
    const copy = document.createElement('span');

    copy.dataset.contributionMusic = 'controls';
    legend.prepend(copy);
    table = document.querySelector(CALENDAR_SELECTOR);
    const playheadCopy = document.createElement('div');

    playheadCopy.dataset.contributionMusic = 'playhead';
    table.parentElement.append(playheadCopy);
    ({ calendar, cells } = readCalendar(table));
    player = mountCalendarPlayer({ table, calendar, cells, engine, timers });

    expect(document.querySelectorAll('[data-contribution-music]')).toHaveLength(1);
    expect(host()).not.toBe(copy);
  });

  it('goes above the calendar when the legend is missing', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mount(calendarHtml({ start: '2026-11-01', days: [day(1), day(2)] }));

    expect(table.parentElement.previousElementSibling).toBe(host());
    expect(console.warn).toHaveBeenCalledOnce();
  });
});
