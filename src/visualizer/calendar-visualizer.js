import { measureColumns, xAtSlot, xAtWeek } from './geometry.js';
import { createPlayhead } from './playhead.js';
import { createCellEffects } from './cell-effects.js';

// Shows a song's progress on its calendar: the playhead and the cell effects, driven by the
// player's note and progress reports. It generates no music and plays no audio.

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
  let run = null;
  // Effects still fading after the last song ended, cancelled by the next start or by destroy.
  let fading = null;

  const move = (current) => {
    const x = current.reducedMotion ? xAtWeek(current.layout, current.slot) : xAtSlot(current.layout, current.slot);

    current.playhead.moveTo(x);
  };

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
    /** Shows the playhead at the start. Call when the music starts. */
    start: ({ reducedMotion = false } = {}) => {
      stop();
      fading?.clear();
      fading = null;

      const current = {
        playhead: createPlayhead({ container }),
        effects: createCellEffects({ reducedMotion }),
        reducedMotion,
        slot: 0,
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
    /** A day's note is sounding: light up its cell. */
    noteOn: (note) => {
      const cell = cells[note.week]?.[note.weekday];

      if (!run || !cell) {
        return;
      }

      run.effects.glow(cell, {
        strength: Math.min(Math.max((note.velocity - 0.3) / 0.7, 0), 1),
        durationMs: (note.durationSlots / song.daysPerSecond) * 1000,
      });
    },
    /** Moves the playhead to `position` (0–1) through the song. */
    progress: ({ position }) => {
      if (run) {
        run.slot = position * song.slotCount;
        move(run);
      }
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
  };
};
