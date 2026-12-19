import { beforeEach, describe, expect, it } from 'vitest';
import { createCalendarVisualizer, isActiveDay } from '../../src/visualizer/calendar-visualizer.js';
import { generateSong } from '../../src/music/music-generator.js';
import { PLAYHEAD_COLOUR } from '../../src/visualizer/playhead.js';
import { createFakeResizeObserver, installFakeAnimations, layOutCalendar } from '../helpers/fake-dom.js';
import { makeCalendar } from '../helpers/calendar-data.js';

// Week 0: Monday, Wednesday and Friday only. Week 1: nothing. Week 2: every day.
// Week 3: starts on a Tuesday (padding before), with Tuesday and Saturday active.
const LEVELS = [
  [0, 2, 0, 4, 0, 1, 0],
  [0, 0, 0, 0, 0, 0, 0],
  [3, 3, 3, 3, 3, 3, 3],
  [null, null, 1, 0, 0, 0, 2],
];
const CALENDAR = makeCalendar(LEVELS);
const SONG = { ...generateSong(CALENDAR), weeksPerSecond: 2 };
const WEEK_MS = 500;

const stepOf = (week) => ({ step: week, notes: SONG.notes.filter((note) => note.week === week) });
const playhead = () => document.querySelector('[data-contribution-music="playhead"]');
const playheadLeft = () => Number(/translateX\(([-\d.]+)px\)/.exec(playhead().style.transform)[1]);
const barWidth = () => parseFloat(playhead().style.width);
const barCentre = () => playheadLeft() + barWidth() / 2;

describe('createCalendarVisualizer', () => {
  let fake;
  let resize;
  let container;
  let table;
  let cells;
  let layout;
  let visualizer;

  // The left edge of week `week`: the middle of the gap before its cells.
  const edgeX = (week) =>
    layout.firstLeft - layout.originX + week * layout.pitch - (layout.pitch - layout.cellSize) / 2;
  const litCells = () => fake.inEffect().map(({ element }) => element);
  const zeroDayCells = () =>
    cells.flatMap((week, w) => week.filter((cell, d) => cell && LEVELS[w][d] === 0));
  const create = (weeks = CALENDAR.weeks) =>
    createCalendarVisualizer({ table, container, cells, weeks, song: SONG, ResizeObserverClass: resize.ResizeObserverClass });

  beforeEach(() => {
    document.body.innerHTML = '<div id="scroller"><table></table></div>';
    container = document.getElementById('scroller');
    table = container.querySelector('table');
    cells = LEVELS.map((week) => week.map((level) => (level === null ? null : document.createElement('td'))));
    layout = layOutCalendar(container, cells);
    fake = installFakeAnimations();
    resize = createFakeResizeObserver();
    visualizer = create();
  });

  describe('when started', () => {
    beforeEach(() => visualizer.start());

    it('puts a bar at the left edge of the first week, spanning the seven rows', () => {
      expect(playhead().parentElement).toBe(container);
      expect(playhead().getAttribute('aria-hidden')).toBe('true');
      expect(barCentre()).toBeCloseTo(edgeX(0));
      expect(parseFloat(playhead().style.top)).toBeCloseTo(layout.top - layout.originY);
      expect(parseFloat(playhead().style.height)).toBeCloseTo(6 * layout.pitch + layout.cellSize);
    });

    it('is a thin purple bar: no frame, outline or glow', () => {
      expect(barWidth()).toBe(2);
      // GitHub's own purple, with its light and dark variants. (The rendered colour is checked in
      // Firefox by scripts/check-live.mjs.)
      expect(PLAYHEAD_COLOUR).toBe('var(--fgColor-done, #8957e5)');
      expect(playhead().style.border).toBe('');
      expect(playhead().style.boxShadow).toBe('');
    });

    it('sits in the gap, clear of the cells on either side, and lets clicks through', () => {
      const cellLeft = layout.firstLeft - layout.originX;
      const previousCellRight = cellLeft - (layout.pitch - layout.cellSize);

      expect(playheadLeft() + barWidth()).toBeLessThan(cellLeft);
      expect(playheadLeft()).toBeGreaterThan(previousCellRight);
      expect(playhead().style.pointerEvents).toBe('none');
    });

    it('makes the scroll container its containing block', () => {
      expect(container.style.position).toBe('relative');
    });

    it('lights only the days with contributions: Monday, Wednesday and Friday', () => {
      visualizer.step(stepOf(0));

      expect(litCells()).toEqual([cells[0][1], cells[0][3], cells[0][5]]);
    });

    it('leaves every day without contributions untouched, all song long', () => {
      [0, 1, 2, 3].forEach((week) => visualizer.step(stepOf(week)));

      const touched = new Set(fake.animations.map(({ element }) => element));
      zeroDayCells().forEach((cell) => expect(touched.has(cell)).toBe(false));
    });

    it('lights nothing in a week without contributions, while the playhead still travels through it', () => {
      visualizer.step(stepOf(0));
      visualizer.progress({ position: 1 / 4 });
      visualizer.step(stepOf(1));

      expect(litCells()).toEqual([]);
      expect(barCentre()).toBeCloseTo(edgeX(1));
      expect(visualizer.week).toBe(1);
    });

    it("puts the previous week back and lights only the new week's active days", () => {
      visualizer.step(stepOf(0));
      visualizer.progress({ position: 2 / 4 });
      visualizer.step(stepOf(2));

      expect(litCells()).toEqual(cells[2]);
      expect(barCentre()).toBeCloseTo(edgeX(2));
    });

    it('lights only the real, active days of a partial week', () => {
      visualizer.step(stepOf(3));

      expect(litCells()).toEqual([cells[3][2], cells[3][6]]);
    });

    it('glows busier days more strongly', () => {
      visualizer.step(stepOf(0));
      const scaleOf = (cell) =>
        Number(/scale\(([\d.]+)\)/.exec(fake.inEffect().find(({ element }) => element === cell).keyframes[0].transform)[1]);

      // Wednesday is level 4, Monday 2, Friday 1.
      expect(scaleOf(cells[0][3])).toBeGreaterThan(scaleOf(cells[0][1]));
      expect(scaleOf(cells[0][1])).toBeGreaterThan(scaleOf(cells[0][5]));
    });

    it('glows for the length of the week', () => {
      visualizer.step(stepOf(2));

      fake.inEffect().forEach(({ options }) => expect(options.duration).toBe(WEEK_MS));
    });

    it('ignores a step for a week the calendar does not have', () => {
      visualizer.step({ step: 99, notes: [] });

      expect(fake.animations).toHaveLength(0);
      expect(visualizer.week).toBe(0);
    });

    it('measures again when the calendar is resized mid-song, keeping its place in the week', () => {
      visualizer.step(stepOf(2));
      visualizer.progress({ position: 2.5 / 4 });
      layout = layOutCalendar(container, cells, { cellSize: 8.2, gap: 2.6 });
      resize.instances[0].trigger();

      expect(barCentre()).toBeCloseTo((edgeX(2) + edgeX(3)) / 2);
      // A 2.6px gap leaves room for a 1.6px bar, with clear space on either side.
      expect(barWidth()).toBeCloseTo(1.6);
    });

    describe('as the song plays', () => {
      // Positions are reported as 0–1 through the 4-week song.
      const at = (weeks) => visualizer.progress({ position: weeks / 4 });

      it("travels smoothly from a week's left edge toward the next week's", () => {
        at(0.5);
        expect(barCentre()).toBeCloseTo((edgeX(0) + edgeX(1)) / 2);

        at(1.25);
        expect(barCentre()).toBeCloseTo(edgeX(1) + (edgeX(2) - edgeX(1)) / 4);
      });

      it("arrives at each week's left edge just as that week starts", () => {
        [1, 2, 3].forEach((week) => {
          at(week - 0.001);
          expect(barCentre()).toBeLessThan(edgeX(week));
          at(week);
          expect(barCentre()).toBeCloseTo(edgeX(week));
        });
      });

      it('moves forward a little on every report, never jumping a whole week', () => {
        const positions = [];

        for (let frame = 0; frame <= 240; frame += 1) {
          at((frame / 240) * 4);
          positions.push(barCentre());
        }

        positions.slice(1).forEach((x, index) => {
          expect(x).toBeGreaterThanOrEqual(positions[index]);
          expect(x - positions[index]).toBeLessThan(layout.pitch / 10);
        });
      });

      it('reaches the end of the last week as the song ends', () => {
        at(4);

        expect(barCentre()).toBeCloseTo(edgeX(4));
      });

      it('is moved only by progress, so lighting a week does not move it', () => {
        at(1.5);
        const x = barCentre();

        visualizer.step(stepOf(2));
        expect(barCentre()).toBe(x);
      });

      it('holds still while paused, and carries on from the same place', () => {
        at(1.4);
        const pausedAt = barCentre();

        visualizer.pause();
        // No progress is reported while paused.
        expect(barCentre()).toBe(pausedAt);
        visualizer.resume();
        at(1.45);
        expect(barCentre()).toBeGreaterThan(pausedAt);
        expect(barCentre() - pausedAt).toBeCloseTo(0.05 * layout.pitch);
      });

      it('starts again from the first week when restarted', () => {
        at(2.7);
        visualizer.start();

        expect(barCentre()).toBeCloseTo(edgeX(0));
      });

      it('has no CSS transition, so it never lags behind the audio', () => {
        at(1.5);

        expect(playhead().style.transition).toBe('');
      });

      it('stays spanning the seven rows as it travels', () => {
        at(2.3);

        expect(parseFloat(playhead().style.top)).toBeCloseTo(layout.top - layout.originY);
        expect(parseFloat(playhead().style.height)).toBeCloseTo(6 * layout.pitch + layout.cellSize);
      });
    });

    it('watches both the container and the table for resizing', () => {
      expect([...resize.instances[0].targets]).toEqual([container, table]);
    });

    it('pauses and resumes the glows, keeping the week and its lit days', () => {
      visualizer.step(stepOf(0));
      visualizer.pause();

      expect(fake.inEffect().every(({ playState }) => playState === 'paused')).toBe(true);
      expect(litCells()).toEqual([cells[0][1], cells[0][3], cells[0][5]]);
      expect(visualizer.week).toBe(0);

      visualizer.resume();
      expect(fake.inEffect().every(({ playState }) => playState === 'running')).toBe(true);
      expect(litCells()).toEqual([cells[0][1], cells[0][3], cells[0][5]]);
    });

    describe('then stopped', () => {
      beforeEach(() => {
        visualizer.step(stepOf(2));
        visualizer.stop();
      });

      it('removes the playhead, restores the container, and stops watching for resizes', () => {
        expect(playhead()).toBeNull();
        expect(container.style.position).toBe('');
        expect(resize.instances[0].isDisconnected).toBe(true);
        expect(visualizer.week).toBeNull();
      });

      it('puts every cell back', () => {
        expect(fake.inEffect()).toHaveLength(0);
      });

      it('ignores steps that arrive afterwards', () => {
        visualizer.step(stepOf(0));

        expect(fake.inEffect()).toHaveLength(0);
        expect(playhead()).toBeNull();
      });
    });

    it('puts everything back when the song ends', () => {
      visualizer.step(stepOf(3));
      visualizer.finish();

      expect(playhead()).toBeNull();
      expect(fake.inEffect()).toHaveLength(0);
    });
  });

  it('judges activity by exact counts when the calendar has them', () => {
    const withCounts = makeCalendar(LEVELS, LEVELS.map((week) => week.map((level) => (level === null ? 0 : level * 3))));

    visualizer = create(withCounts.weeks);
    visualizer.start();
    visualizer.step(stepOf(0));

    expect(litCells()).toEqual([cells[0][1], cells[0][3], cells[0][5]]);
  });

  it('keeps only active days lit with reduced motion, and only brightens them', () => {
    visualizer.start({ reducedMotion: true });
    visualizer.step(stepOf(0));

    expect(litCells()).toEqual([cells[0][1], cells[0][3], cells[0][5]]);
    fake.inEffect().forEach(({ keyframes }) => keyframes.forEach((keyframe) => expect(keyframe).not.toHaveProperty('transform')));
  });

  describe('with reduced motion', () => {
    beforeEach(() => visualizer.start({ reducedMotion: true }));

    it("jumps from week to week's left edge as each week starts, without travelling", () => {
      visualizer.progress({ position: 0.5 / 4 });
      expect(barCentre()).toBeCloseTo(edgeX(0));

      visualizer.step(stepOf(1));
      expect(barCentre()).toBeCloseTo(edgeX(1));

      visualizer.progress({ position: 1.9 / 4 });
      expect(barCentre()).toBeCloseTo(edgeX(1));
    });

    it('stays on its week across a resize', () => {
      visualizer.step(stepOf(2));
      layout = layOutCalendar(container, cells, { cellSize: 8.2, gap: 2.6 });
      resize.instances[0].trigger();

      expect(barCentre()).toBeCloseTo(edgeX(2));
    });
  });

  it('leaves the position of an already positioned container alone', () => {
    container.style.position = 'absolute';
    visualizer.start();
    visualizer.stop();

    expect(container.style.position).toBe('absolute');
  });

  it('keeps the playing week in view when the calendar scrolls', () => {
    Object.defineProperties(container, {
      scrollWidth: { value: 1000 },
      clientWidth: { value: 200 },
    });
    visualizer.start();
    visualizer.progress({ position: 3 / 4 });

    expect(container.scrollLeft).toBeCloseTo(edgeX(3) - 100);
  });

  it('works without ResizeObserver', () => {
    const plain = createCalendarVisualizer({ table, container, cells, weeks: CALENDAR.weeks, song: SONG, ResizeObserverClass: undefined });

    plain.start();
    plain.step(stepOf(1));
    plain.stop();

    expect(playhead()).toBeNull();
  });
});

describe('isActiveDay', () => {
  it.each([
    [{ date: '2026-01-05', level: 2, count: null }, true],
    [{ date: '2026-01-05', level: 0, count: null }, false],
    [{ date: '2026-01-05', level: 1, count: 3 }, true],
    [{ date: '2026-01-05', level: 0, count: 0 }, false],
    [{ date: null, level: 0, count: null }, false],
    [undefined, false],
  ])('%j is active: %s', (day, active) => {
    expect(isActiveDay(day)).toBe(active);
  });
});
