// Lights up GitHub's own calendar cells as their notes play, without touching their classes,
// attributes or colours: every effect is a Web Animation, so cancelling it restores the cell
// exactly. Every animation is tracked, so all of them can be paused or cancelled at once.
//
// The cells of a week light up together, when the week starts playing. A day with contributions
// flashes (glow), more for busier days, then stays a little brighter while the song goes on
// (trail), so the part already played shows. A day without contributions is only outlined for the
// length of its week, and leaves no trail. When the song ends, the trail holds for a moment, then
// fades.

const TRAIL = { filter: 'brightness(1.25) saturate(1.2)' };
const PLAIN = { filter: 'brightness(1) saturate(1)' };
export const HOLD_MS = 1000;
export const FADE_MS = 1200;

// The glow scales the cell slightly, which also lifts it above its neighbours, so its halo isn't
// hidden under the cells painted after it.
const glowKeyframes = (strength) => [
  {
    transform: `scale(${1 + 0.25 * strength})`,
    filter: `brightness(${1.4 + 0.8 * strength}) saturate(1.3)`,
    boxShadow: `0 0 ${3 + 6 * strength}px ${1 + strength}px var(--fgColor-accent, #2f81f7)`,
  },
  { transform: 'scale(1)', ...TRAIL, boxShadow: '0 0 0 0 transparent' },
];

// With reduced motion, nothing moves or spreads: the cell only brightens, then settles.
const calmKeyframes = (strength) => [{ filter: `brightness(${1.3 + 0.5 * strength})` }, TRAIL];

// A day without contributions, in the week being played: a thin inner outline, visible on both
// light and dark themes, which fades over the week. Nothing moves, so it suits reduced motion too.
const MARK_KEYFRAMES = [
  { boxShadow: 'inset 0 0 0 1px var(--fgColor-accent, #2f81f7)' },
  { boxShadow: 'inset 0 0 0 1px transparent' },
];

/**
 * @param {{ reducedMotion: boolean }} options
 */
export const createCellEffects = ({ reducedMotion }) => {
  // Each lit cell, to its current animation (glow, then trail).
  const lit = new Map();
  // Outlines on days without contributions, while their week plays.
  const marks = new Set();
  const fades = new Set();
  let isActive = true;

  const track = (cell, animation) => {
    lit.get(cell)?.cancel();
    lit.set(cell, animation);
  };

  const trail = (cell) => {
    track(cell, cell.animate([TRAIL], { duration: 0, fill: 'forwards' }));
  };

  const glow = (cell, { strength, durationMs }) => {
    const animation = cell.animate(reducedMotion ? calmKeyframes(strength) : glowKeyframes(strength), {
      duration: Math.max(durationMs, 250),
      easing: 'ease-out',
      fill: 'forwards',
    });

    track(cell, animation);
    animation.addEventListener('finish', () => {
      // Only if the glow is still this cell's latest effect, and the effects weren't cleared.
      if (isActive && lit.get(cell) === animation) {
        trail(cell);
      }
    });
  };

  const mark = (cell, durationMs) => {
    const animation = cell.animate(MARK_KEYFRAMES, { duration: durationMs, easing: 'ease-in' });

    marks.add(animation);
    animation.addEventListener('finish', () => marks.delete(animation));
  };

  const everything = () => [...lit.values(), ...marks];

  return {
    /**
     * Lights a week's column: every cell at once. `cells` is the week's cells by weekday (null
     * for padding), and `notes` its days' notes, each with a `weekday` and a `strength` (0–1).
     * The effects last `durationMs`, the length of the week.
     */
    lightWeek: (cells, notes, durationMs) => {
      if (!isActive) {
        return;
      }

      const byWeekday = new Map(notes.map((note) => [note.weekday, note]));

      cells.forEach((cell, weekday) => {
        if (!cell) {
          return;
        }

        const note = byWeekday.get(weekday);

        if (note) {
          glow(cell, { strength: note.strength, durationMs });
        } else {
          mark(cell, durationMs);
        }
      });
    },
    pause: () => everything().forEach((animation) => animation.pause()),
    resume: () => everything().forEach((animation) => animation.play()),
    /**
     * For the end of the song: every lit cell, including any still glowing, holds its trail, then
     * fades back to its own colour.
     */
    fadeOut: () => {
      isActive = false;
      marks.forEach((animation) => animation.cancel());
      marks.clear();
      lit.forEach((animation, cell) => {
        animation.cancel();

        const fade = cell.animate([TRAIL, PLAIN], { duration: FADE_MS, delay: HOLD_MS, fill: 'backwards', easing: 'ease-in' });

        fades.add(fade);
        fade.addEventListener('finish', () => fades.delete(fade));
      });
      lit.clear();
    },
    /** Puts every cell back as it was, at once. */
    clear: () => {
      isActive = false;
      lit.forEach((animation) => animation.cancel());
      lit.clear();
      marks.forEach((animation) => animation.cancel());
      marks.clear();
      fades.forEach((fade) => fade.cancel());
      fades.clear();
    },
    get litCount() {
      return lit.size;
    },
    get fadingCount() {
      return fades.size;
    },
  };
};
