import { beforeEach, describe, expect, it } from 'vitest';
import { createCalendarVisualizer } from '../../src/visualizer/calendar-visualizer.js';
import { createFakeResizeObserver, installFakeAnimations, layOutCalendar } from '../helpers/fake-dom.js';

const WEEKS = 4;
const SONG = { stepCount: WEEKS, weeksPerSecond: 2 };
const WEEK_MS = 500;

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

  // Where the frame around week `week` starts: half a gap before the column.
  const frameLeft = (week) =>
    layout.firstLeft - layout.originX + week * layout.pitch - (layout.pitch - layout.cellSize) / 2;
  const animatedCells = () => new Set(fake.inEffect().map(({ element }) => element));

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

  describe('when started', () => {
    beforeEach(() => visualizer.start());

    it('frames the first week, spanning the rows', () => {
      expect(playhead().parentElement).toBe(container);
      expect(playhead().getAttribute('aria-hidden')).toBe('true');
      expect(playheadLeft()).toBeCloseTo(frameLeft(0));
      expect(parseFloat(playhead().style.width)).toBeCloseTo(layout.pitch);
      expect(parseFloat(playhead().style.height)).toBeCloseTo(6 * layout.pitch + layout.cellSize + 4);
    });

    it('makes the scroll container its containing block', () => {
      expect(container.style.position).toBe('relative');
    });

    it('jumps the frame between weeks, without a slide that would lag the music', () => {
      expect(playhead().style.transition).toBe('');
    });

    describe('when a week starts', () => {
      beforeEach(() => {
        visualizer.step({ step: 2, notes: [{ weekday: 1, strength: 1 }, { weekday: 5, strength: 0.4 }] });
      });

      it("moves the frame to the week's column", () => {
        expect(playheadLeft()).toBeCloseTo(frameLeft(2));
        expect(visualizer.week).toBe(2);
      });

      it('lights all seven of its cells together, and no others', () => {
        expect(animatedCells()).toEqual(new Set(cells[2]));
      });

      it('lights them for the length of the week', () => {
        fake.inEffect().forEach(({ options }) => expect(options.duration).toBe(WEEK_MS));
      });
    });

    it('stays on a week until the next one starts', () => {
      visualizer.step({ step: 1, notes: [] });
      const left = playheadLeft();

      layout = layOutCalendar(container, cells);
      expect(playheadLeft()).toBe(left);
      visualizer.step({ step: 2, notes: [] });
      expect(playheadLeft()).toBeCloseTo(frameLeft(2));
    });

    it('ignores a step for a week the calendar does not have', () => {
      visualizer.step({ step: 99, notes: [] });

      expect(fake.animations).toHaveLength(0);
      expect(visualizer.week).toBe(0);
    });

    it('measures again when the calendar is resized mid-song, staying on the week', () => {
      visualizer.step({ step: 2, notes: [] });
      layout = layOutCalendar(container, cells, { cellSize: 8.2, gap: 2.6 });
      resize.instances[0].trigger();

      expect(playheadLeft()).toBeCloseTo(frameLeft(2));
      expect(parseFloat(playhead().style.width)).toBeCloseTo(layout.pitch);
    });

    it('watches both the container and the table for resizing', () => {
      expect([...resize.instances[0].targets]).toEqual([container, table]);
    });

    it('pauses and resumes the cell effects, keeping the week', () => {
      visualizer.step({ step: 1, notes: [{ weekday: 0, strength: 1 }] });
      visualizer.pause();
      expect(fake.inEffect().every(({ playState }) => playState === 'paused')).toBe(true);
      expect(visualizer.week).toBe(1);
      visualizer.resume();
      expect(fake.inEffect().every(({ playState }) => playState === 'running')).toBe(true);
      expect(playheadLeft()).toBeCloseTo(frameLeft(1));
    });

    describe('then stopped', () => {
      beforeEach(() => {
        visualizer.step({ step: 0, notes: [{ weekday: 0, strength: 1 }] });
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
        visualizer.step({ step: 1, notes: [{ weekday: 0, strength: 1 }] });

        expect(fake.inEffect()).toHaveLength(0);
        expect(playhead()).toBeNull();
      });
    });

    describe('then finished', () => {
      beforeEach(() => {
        visualizer.step({ step: 3, notes: [{ weekday: 6, strength: 1 }] });
        visualizer.finish();
      });

      it('removes the playhead, but lets the lit cells fade', () => {
        expect(playhead()).toBeNull();
        expect(fake.inEffect()).toHaveLength(1);
        expect(fake.inEffect()[0].element).toBe(cells[3][6]);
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

  it('lights only the real days of a partial week', () => {
    cells[0] = [null, null, ...cells[0].slice(2)];
    visualizer.start();
    visualizer.step({ step: 0, notes: [{ weekday: 3, strength: 1 }] });

    expect(animatedCells()).toEqual(new Set(cells[0].filter(Boolean)));
    expect(animatedCells().size).toBe(5);
  });

  it('leaves the position of an already positioned container alone', () => {
    container.style.position = 'absolute';
    visualizer.start();
    visualizer.stop();

    expect(container.style.position).toBe('absolute');
  });

  it('drops the glow from the frame with reduced motion, and only brightens cells', () => {
    visualizer.start({ reducedMotion: true });
    visualizer.step({ step: 1, notes: [{ weekday: 2, strength: 1 }] });

    expect(playhead().style.boxShadow).toBe('none');
    expect(playheadLeft()).toBeCloseTo(frameLeft(1));
    fake.inEffect().forEach(({ keyframes }) => keyframes.forEach((keyframe) => expect(keyframe).not.toHaveProperty('transform')));
  });

  it('keeps the playing week in view when the calendar scrolls', () => {
    Object.defineProperties(container, {
      scrollWidth: { value: 1000 },
      clientWidth: { value: 200 },
    });
    visualizer.start();
    visualizer.step({ step: 3, notes: [] });

    expect(container.scrollLeft).toBeCloseTo(frameLeft(3) + layout.pitch / 2 - 100);
  });

  it('works without ResizeObserver', () => {
    const plain = createCalendarVisualizer({ table, container, cells, song: SONG, ResizeObserverClass: undefined });

    plain.start();
    plain.step({ step: 1, notes: [] });
    plain.stop();

    expect(playhead()).toBeNull();
  });
});
