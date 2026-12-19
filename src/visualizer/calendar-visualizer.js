import { columnEdge, measureColumns } from './geometry.js';
import { createPlayhead } from './playhead.js';
import { createCellEffects } from './cell-effects.js';

// Shows a song's progress on its calendar, a week at a time: when the player reports that a week
// has started, the playhead moves to that week's left edge and the week's days with contributions light
// up. Days without contributions are left exactly as GitHub draws them. It generates no music and
// plays no audio.

const MAX_LEVEL = 4;

// Whether a day had any contributions: its exact count when the calendar has counts, else its
// level. Padding (no date) never is.
export const isActiveDay = (day) => {
  if (!day?.date) {
    return false;
  }

  return typeof day.count === 'number' ? day.count > 0 : day.level > 0;
};

/**
 * @param {{
 *   table: HTMLElement, container: HTMLElement, cells: Array<Array<HTMLElement|null>>,
 *   weeks: Array<Array<{ date, level, count }>>, song: object,
 *   ResizeObserverClass?: typeof ResizeObserver,
 * }} options `cells[week][weekday]` and `weeks[week][weekday]` as from the calendar adapter;
 *   `container` is the calendar's scroll container.
 */
export const createCalendarVisualizer = ({
  table,
  container,
  cells,
  weeks,
  song,
  ResizeObserverClass = globalThis.ResizeObserver,
}) => {
  const weekMs = 1000 / song.weeksPerSecond;
  let run = null;

  // The week's active days, with how strongly each should glow: from its note when it has one,
  // else from its level.
  const activeDaysOf = (week, notes) => {
    const strengths = new Map(notes.map(({ weekday, strength }) => [weekday, strength]));

    return cells[week].flatMap((cell, weekday) => {
      const day = weeks[week]?.[weekday];

      if (!cell || !isActiveDay(day)) {
        return [];
      }

      return [{ cell, strength: strengths.get(weekday) ?? day.level / MAX_LEVEL }];
    });
  };

  const move = (current) => current.playhead.moveTo(columnEdge(current.layout, current.week));

  const layOut = (current) => {
    current.layout = measureColumns(container, cells);
    current.playhead.setBounds(current.layout);
  };

  const teardown = (current) => {
    current.observer?.disconnect();
    current.playhead.remove();
    run = null;
  };

  const stop = () => {
    if (run) {
      const { effects } = run;

      teardown(run);
      effects.clear();
    }
  };

  return {
    /** Shows the playhead at the first week. Call when the music starts. */
    start: ({ reducedMotion = false } = {}) => {
      stop();

      const current = {
        playhead: createPlayhead({ container }),
        effects: createCellEffects({ reducedMotion }),
        week: 0,
        layout: null,
        observer: null,
      };

      layOut(current);
      move(current);

      // The calendar is fluid: a window or sidebar resize mid-song moves its columns.
      if (ResizeObserverClass) {
        current.observer = new ResizeObserverClass(() => {
          if (run === current) {
            layOut(current);
            move(current);
          }
        });
        current.observer.observe(container);
        current.observer.observe(table);
      }

      run = current;
    },
    /**
     * A week has started playing: move the playhead to its left edge, put the previous week's cells
     * back, and light
     * this week's days that have contributions. `notes` are its days' notes, as the player reports
     * them; they set how strongly each day glows.
     */
    step: ({ step, notes }) => {
      if (!run || step < 0 || step >= cells.length) {
        return;
      }

      run.week = step;
      move(run);
      run.effects.lightWeek(activeDaysOf(step, notes), weekMs);
    },
    pause: () => run?.effects.pause(),
    resume: () => run?.effects.resume(),
    /** The song ended: remove the playhead and put the calendar back as it was. */
    finish: stop,
    /** Playback stopped early: put the calendar back as it was, at once. */
    stop,
    destroy: stop,
    get isRunning() {
      return run !== null;
    },
    /** The week the playhead is on, or null when not playing. */
    get week() {
      return run ? run.week : null;
    },
  };
};
