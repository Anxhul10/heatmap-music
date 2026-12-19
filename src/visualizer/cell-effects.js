// Lights up GitHub's own calendar cells as their notes play, without touching their classes,
// attributes or colours: every effect is a Web Animation, so cancelling it restores the cell
// exactly. Every animation is tracked, so all of them can be paused or cancelled at once.
//
// A playing day flashes (glow), then stays a little brighter while the song goes on (trail), so
// the part already played shows. When the song ends, the trail holds for a moment, then fades.

const TRAIL = { filter: 'brightness(1.25) saturate(1.2)' };
const PLAIN = { filter: 'brightness(1) saturate(1)' };
export const HOLD_MS = 1000;
export const FADE_MS = 1200;

// The glow scales the cell slightly, which also lifts it above its neighbours, so its halo isn't
// hidden under the cells painted after it.
const glowKeyframes = (strength) => [
  {
    transform: `scale(${1 + 0.35 * strength})`,
    filter: `brightness(${1.4 + 0.8 * strength}) saturate(1.3)`,
    boxShadow: `0 0 ${3 + 6 * strength}px ${1 + strength}px var(--fgColor-accent, #2f81f7)`,
  },
  { transform: 'scale(1)', ...TRAIL, boxShadow: '0 0 0 0 transparent' },
];

// With reduced motion, nothing moves or spreads: the cell only brightens, then settles.
const calmKeyframes = (strength) => [{ filter: `brightness(${1.3 + 0.5 * strength})` }, TRAIL];

/**
 * @param {{ reducedMotion: boolean }} options
 */
export const createCellEffects = ({ reducedMotion }) => {
  // Each lit cell, to its current animation (glow, then trail).
  const lit = new Map();
  const fades = new Set();
  let isActive = true;

  const track = (cell, animation) => {
    lit.get(cell)?.cancel();
    lit.set(cell, animation);
  };

  const trail = (cell) => {
    track(cell, cell.animate([TRAIL], { duration: 0, fill: 'forwards' }));
  };

  return {
    /** Flashes `cell` for a note of `strength` (0–1) lasting `durationMs`. */
    glow: (cell, { strength, durationMs }) => {
      if (!isActive) {
        return;
      }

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
    },
    pause: () => lit.forEach((animation) => animation.pause()),
    resume: () => lit.forEach((animation) => animation.play()),
    /**
     * For the end of the song: every lit cell, including any still glowing, holds its trail, then
     * fades back to its own colour.
     */
    fadeOut: () => {
      isActive = false;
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
