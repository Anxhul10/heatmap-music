import { beforeEach, describe, expect, it } from 'vitest';
import { createCalendarVisualizer } from '../../src/visualizer/calendar-visualizer.js';
import { createFakeResizeObserver, installFakeAnimations, layOutCalendar } from '../helpers/fake-dom.js';

const WEEKS = 4;
const SONG = { slotCount: WEEKS * 7, daysPerSecond: 7 };

const playheadX = () => {
  const playhead = document.querySelector('[data-contribution-music="playhead"]');

  return Number(/translateX\(([-\d.]+)px\)/.exec(playhead.style.transform)[1]) + 1;
};

describe('createCalendarVisualizer', () => {
  let fake;
  let resize;
  let container;
  let table;
  let cells;
  let layout;
  let visualizer;

  beforeEach(() => {
    document.body.innerHTML = '<div id="scroller"><table></table></div>';
    container = document.getElementById('scroller');
    table = container.querySelector('table');
    cells = Array.from({ length: WEEKS }, () => Array.from({ length: 7 }, () => document.createElement('td')));
    layout = layOutCalendar(container, cells);
    fake = installFakeAnimations();
    resize = createFakeResizeObserver();
    visualizer = createCalendarVisualizer({
      table,
      container,
      cells,
      song: SONG,
      ResizeObserverClass: resize.ResizeObserverClass,
    });
  });

  const columnX = (week) => layout.firstLeft - layout.originX + week * layout.pitch;

  describe('when started', () => {
    beforeEach(() => visualizer.start());

    it('adds a playhead at the first column, spanning the rows', () => {
      const playhead = document.querySelector('[data-contribution-music="playhead"]');

      expect(playhead.parentElement).toBe(container);
      expect(playhead.getAttribute('aria-hidden')).toBe('true');
      expect(playheadX()).toBeCloseTo(columnX(0));
      expect(parseFloat(playhead.style.height)).toBeCloseTo(6 * layout.pitch + layout.cellSize);
    });

    it('makes the scroll container its containing block', () => {
      expect(container.style.position).toBe('relative');
    });

    it('moves the playhead with the song, across each week as it plays', () => {
      visualizer.progress({ position: 0.5 });
      expect(playheadX()).toBeCloseTo(columnX(2));

      visualizer.progress({ position: 0.5 + 3.5 / SONG.slotCount });
      expect(playheadX()).toBeCloseTo(columnX(2) + layout.pitch / 2);
    });

    it("lights the cell of each day's note", () => {
      visualizer.noteOn({ week: 1, weekday: 3, velocity: 1, durationSlots: 2 });

      expect(fake.animations).toHaveLength(1);
      expect(fake.animations[0].element).toBe(cells[1][3]);
      expect(fake.animations[0].options.duration).toBeCloseTo((2 / 7) * 1000);
    });

    it('ignores a note for a cell that is not there', () => {
      visualizer.noteOn({ week: 99, weekday: 0, velocity: 1, durationSlots: 1 });

      expect(fake.animations).toHaveLength(0);
    });

    it('measures again when the calendar is resized mid-song', () => {
      visualizer.progress({ position: 0.5 });
      layout = layOutCalendar(container, cells, { cellSize: 8.2, gap: 2.6 });
      resize.instances[0].trigger();

      expect(playheadX()).toBeCloseTo(columnX(2));
    });

    it('watches both the container and the table for resizing', () => {
      expect([...resize.instances[0].targets]).toEqual([container, table]);
    });

    it('pauses and resumes the cell effects', () => {
      visualizer.noteOn({ week: 0, weekday: 0, velocity: 1, durationSlots: 1 });
      visualizer.pause();
      expect(fake.animations[0].playState).toBe('paused');
      visualizer.resume();
      expect(fake.animations[0].playState).toBe('running');
    });

    describe('then stopped', () => {
      beforeEach(() => {
        visualizer.noteOn({ week: 0, weekday: 0, velocity: 1, durationSlots: 1 });
        visualizer.stop();
      });

      it('removes the playhead, restores the container, and stops watching for resizes', () => {
        expect(document.querySelector('[data-contribution-music="playhead"]')).toBeNull();
        expect(container.style.position).toBe('');
        expect(resize.instances[0].isDisconnected).toBe(true);
      });

      it('puts every cell back', () => {
        expect(fake.inEffect()).toHaveLength(0);
      });

      it('ignores reports that arrive afterwards', () => {
        visualizer.noteOn({ week: 1, weekday: 0, velocity: 1, durationSlots: 1 });
        visualizer.progress({ position: 0.9 });

        expect(fake.inEffect()).toHaveLength(0);
        expect(document.querySelector('[data-contribution-music="playhead"]')).toBeNull();
      });
    });

    describe('then finished', () => {
      beforeEach(() => {
        visualizer.noteOn({ week: 3, weekday: 6, velocity: 1, durationSlots: 1 });
        visualizer.finish();
      });

      it('removes the playhead, but lets the lit cells fade', () => {
        expect(document.querySelector('[data-contribution-music="playhead"]')).toBeNull();
        expect(fake.inEffect()).toHaveLength(1);
        expect(fake.inEffect()[0].options.delay).toBeGreaterThan(0);
      });

      it('cancels the fade when the song starts again', () => {
        visualizer.start();

        expect(fake.inEffect()).toHaveLength(0);
      });

      it('cancels the fade when destroyed', () => {
        visualizer.destroy();

        expect(fake.inEffect()).toHaveLength(0);
      });
    });
  });

  it('leaves the position of an already positioned container alone', () => {
    container.style.position = 'absolute';
    visualizer.start();
    visualizer.stop();

    expect(container.style.position).toBe('absolute');
  });

  it('steps the playhead from week to week with reduced motion', () => {
    visualizer.start({ reducedMotion: true });
    visualizer.progress({ position: (7 + 5) / SONG.slotCount });

    expect(playheadX()).toBeCloseTo(columnX(1));
  });

  it('keeps the playhead in view when the calendar scrolls', () => {
    Object.defineProperties(container, {
      scrollWidth: { value: 1000 },
      clientWidth: { value: 200 },
    });
    visualizer.start();
    visualizer.progress({ position: 0.75 });

    expect(container.scrollLeft).toBeCloseTo(columnX(3) - 100);
  });

  it('works without ResizeObserver', () => {
    const plain = createCalendarVisualizer({ table, container, cells, song: SONG, ResizeObserverClass: undefined });

    plain.start();
    plain.progress({ position: 0.25 });
    plain.stop();

    expect(document.querySelector('[data-contribution-music="playhead"]')).toBeNull();
  });
});
