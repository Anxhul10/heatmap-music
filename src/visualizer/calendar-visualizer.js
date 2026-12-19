import { columnBox, measureColumns } from './geometry.js';
import { createPlayhead } from './playhead.js';
import { createCellEffects } from './cell-effects.js';

// Shows a song's progress on its calendar, a week at a time: when the player reports that a week
// has started, the playhead moves to that week's column and all of the column's cells light up
// together. It generates no music and plays no audio.

/**
 * @param {{
 *   table: HTMLElement, container: HTMLElement, cells: Array<Array<HTMLElement|null>>,
 *   song: object, ResizeObserverClass?: typeof ResizeObserver,
 * }} options `cells[week][weekday]` as from the calendar adapter; `container` is the calendar's
 *   scroll container.
 */
export const createCalendarVisualizer = ({
  table,
  container,
  cells,
  song,
  ResizeObserverClass = globalThis.ResizeObserver,
}) => {
  const weekMs = 1000 / song.weeksPerSecond;
  let run = null;
  // Effects still fading after the last song ended, cancelled by the next start or by destroy.
  let fading = null;

  const move = (current) => current.playhead.moveTo(columnBox(current.layout, current.week));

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
    /** Shows the playhead on the first week. Call when the music starts. */
    start: ({ reducedMotion = false } = {}) => {
      stop();
      fading?.clear();
      fading = null;

      const current = {
        playhead: createPlayhead({ container, reducedMotion }),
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
     * A week has started playing: frame its column and light all of its cells. `notes` are its
     * days' notes, as the player reports them.
     */
    step: ({ step, notes }) => {
      if (!run || step < 0 || step >= cells.length) {
        return;
      }

      run.week = step;
      move(run);
      run.effects.lightWeek(cells[step], notes, weekMs);
    },
    pause: () => run?.effects.pause(),
    resume: () => run?.effects.resume(),
    /** The song ended: remove the playhead, and let the lit cells hold, then fade back. */
    finish: () => {
      if (run) {
        const { effects } = run;

        teardown(run);
        effects.fadeOut();
        fading = effects;
      }
    },
    /** Playback stopped early: put the calendar back as it was, at once. */
    stop,
    destroy: () => {
      stop();
      fading?.clear();
      fading = null;
    },
    get isRunning() {
      return run !== null;
    },
    /** The week the playhead is on, or null when not playing. */
    get week() {
      return run ? run.week : null;
    },
  };
};
