import { beforeEach, describe, expect, it } from 'vitest';
import { createCalendarVisualizer, isActiveDay } from '../../src/visualizer/calendar-visualizer.js';
import { generateSong } from '../../src/music/music-generator.js';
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

describe('createCalendarVisualizer', () => {
  let fake;
  let resize;
  let container;
  let table;
  let cells;
  let layout;
  let visualizer;

  const frameLeft = (week) =>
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

    it('frames the first week, spanning the rows', () => {
      expect(playhead().parentElement).toBe(container);
      expect(playhead().getAttribute('aria-hidden')).toBe('true');
      expect(playheadLeft()).toBeCloseTo(frameLeft(0));
      expect(parseFloat(playhead().style.width)).toBeCloseTo(layout.pitch);
    });

    it('draws the frame only in the gaps around the column, never over a cell', () => {
      const border = parseFloat(playhead().style.borderWidth);
      const gap = layout.pitch - layout.cellSize;
      const cellLeft = layout.firstLeft - layout.originX;
      const cellTop = layout.top - layout.originY;
      const frameLeftEdge = playheadLeft();
      const frameTopEdge = parseFloat(playhead().style.top);
      const frameWidth = parseFloat(playhead().style.width);
      const frameHeight = parseFloat(playhead().style.height);

      expect(border).toBeCloseTo(Math.min(gap / 2, 1.5));
      // The frame's inner edges are at or outside the column's cells, on every side.
      expect(frameLeftEdge + border).toBeLessThanOrEqual(cellLeft + 1e-9);
      expect(frameLeftEdge + frameWidth - border).toBeGreaterThanOrEqual(cellLeft + layout.cellSize - 1e-9);
      expect(frameTopEdge + border).toBeLessThanOrEqual(cellTop + 1e-9);
      expect(frameTopEdge + frameHeight - border).toBeGreaterThanOrEqual(cellTop + 6 * layout.pitch + layout.cellSize - 1e-9);
      // And its outer edges stay within the gaps, clear of the neighbouring columns.
      expect(frameLeftEdge).toBeGreaterThanOrEqual(cellLeft - gap - 1e-9);
      expect(frameLeftEdge + frameWidth).toBeLessThanOrEqual(cellLeft + layout.pitch + 1e-9);
      expect(playhead().style.background).toBe('none');
      expect(playhead().style.boxShadow).toBe('');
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

    it('lights nothing in a week without contributions, but still moves to it', () => {
      visualizer.step(stepOf(0));
      visualizer.step(stepOf(1));

      expect(litCells()).toEqual([]);
      expect(playheadLeft()).toBeCloseTo(frameLeft(1));
      expect(visualizer.week).toBe(1);
    });

    it("puts the previous week back and lights only the new week's active days", () => {
      visualizer.step(stepOf(0));
      visualizer.step(stepOf(2));

      expect(litCells()).toEqual(cells[2]);
      expect(playheadLeft()).toBeCloseTo(frameLeft(2));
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

    it('measures again when the calendar is resized mid-song, staying on the week', () => {
      visualizer.step(stepOf(2));
      layout = layOutCalendar(container, cells, { cellSize: 8.2, gap: 2.6 });
      resize.instances[0].trigger();

      expect(playheadLeft()).toBeCloseTo(frameLeft(2));
      expect(parseFloat(playhead().style.width)).toBeCloseTo(layout.pitch);
      expect(parseFloat(playhead().style.borderWidth)).toBeCloseTo(1.3);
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
    visualizer.step(stepOf(3));

    expect(container.scrollLeft).toBeCloseTo(frameLeft(3) + layout.pitch / 2 - 100);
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
