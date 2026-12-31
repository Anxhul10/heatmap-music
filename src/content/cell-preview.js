import { log } from '../utils/log.js';

// Lets a day be heard on its own: clicking a calendar cell with contributions plays that day's note
// from the song (same pitch and voice, so busier days sound brighter) and briefly lights the cell.
// It works whether or not the song is playing, and leaves GitHub's own click handling alone.
// Days without contributions have no note, so clicking them does nothing.

const FLASH_MS = 350;

const flashKeyframes = (strength, reducedMotion) => {
  const brightness = `brightness(${1.3 + 0.9 * strength})`;

  return reducedMotion
    ? [{ filter: brightness }, { filter: 'brightness(1)' }]
    : [
        { transform: `scale(${1 + 0.24 * strength})`, filter: brightness },
        { transform: 'scale(1)', filter: 'brightness(1)' },
      ];
};

/**
 * @param {{ table: HTMLElement, cells: Array<Array<HTMLElement|null>>, song: object, engine: object,
 *   reducedMotion?: () => boolean }} options
 * @returns {{ playDay: (week: number, weekday: number) => Promise<boolean>, destroy: () => void }}
 */
export const createCellPreview = ({ table, cells, song, engine, reducedMotion = () => false }) => {
  const noteOfCell = new Map();
  const flashes = new Set();

  song.notes.forEach((note) => {
    const cell = note.week === null ? null : cells[note.week]?.[note.weekday];

    if (cell) {
      noteOfCell.set(cell, note);
    }
  });

  const flash = (cell, strength) => {
    if (typeof cell.animate !== 'function') {
      return;
    }

    const animation = cell.animate(flashKeyframes(strength, reducedMotion()), { duration: FLASH_MS, easing: 'ease-out' });

    flashes.add(animation);
    animation.addEventListener('finish', () => flashes.delete(animation));
  };

  const play = async (cell) => {
    const note = noteOfCell.get(cell);

    if (!note) {
      return false;
    }

    flash(cell, note.strength);
    await engine.unlock();

    const session = engine.createSession();

    session.playNote({
      frequency: note.frequency,
      voice: note.voice,
      // Heard alone, not balanced against the rest of its week.
      velocity: 0.3 + 0.7 * note.strength,
      startTime: engine.currentTime + 0.005,
      durationSeconds: note.durationSteps / song.weeksPerSecond,
    });
    session.release();
    return true;
  };

  const onClick = (event) => {
    const cell = event.target?.closest?.('td');

    if (cell && noteOfCell.has(cell)) {
      play(cell).catch((error) => log.warn('Could not play the clicked day.', error));
    }
  };

  table.addEventListener('click', onClick);

  return {
    /** Plays one day's note, as a click on its cell would. Resolves false for a day with no note. */
    playDay: (week, weekday) => {
      const cell = cells[week]?.[weekday];

      return cell ? play(cell) : Promise.resolve(false);
    },
    destroy: () => {
      table.removeEventListener('click', onClick);
      flashes.forEach((animation) => animation.cancel());
      flashes.clear();
    },
  };
};
