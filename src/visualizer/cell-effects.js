// Lights up GitHub's own calendar cells, without touching their classes, attributes or colours:
// every effect is a Web Animation, so cancelling it restores the cell exactly. Every animation is
// tracked, so all of them can be paused or cancelled at once.
//
// Only days with contributions are ever lit. While a week plays, each of its active days glows,
// busier days more strongly, and settles back to its own colour by the end of the week. When the
// next week starts, the previous week's glows are cancelled, so only the playing week's active
// days are lit at any moment. Days without contributions are never animated at all.
//
// The glow stays inside the cell's own box, apart from a slight scale that stays within the gap to
// its neighbours: no halo or shadow that could spill onto an inactive neighbour.

// Busier days brighten and grow more. At full strength a 10px cell grows by 1.2px a side, which
// stays inside GitHub's 3px gap. The glow holds for the first half of the week, so the playing
// week stays clearly lit, then settles back to the cell's own colour by the week's end.
const HOLD = 0.5;

const glowKeyframes = (strength) => {
  const peak = { transform: `scale(${1 + 0.24 * strength})`, filter: `brightness(${1.3 + 0.9 * strength}) saturate(1.3)` };

  return [
    { ...peak, offset: 0 },
    { ...peak, offset: HOLD },
    { transform: 'scale(1)', filter: 'brightness(1) saturate(1)', offset: 1 },
  ];
};

// With reduced motion, nothing moves: the cell only brightens, holds, then settles.
const calmKeyframes = (strength) => {
  const peak = { filter: `brightness(${1.25 + 0.6 * strength})` };

  return [
    { ...peak, offset: 0 },
    { ...peak, offset: HOLD },
    { filter: 'brightness(1)', offset: 1 },
  ];
};

/**
 * @param {{ reducedMotion: boolean }} options
 */
export const createCellEffects = ({ reducedMotion }) => {
  const lit = new Map();
  let isActive = true;

  const cancelAll = () => {
    lit.forEach((animation) => animation.cancel());
    lit.clear();
  };

  return {
    /**
     * Lights the playing week: `days` are its active days, as `{ cell, strength }` with strength
     * from 0 to 1. Whatever the previous week lit is put back first. The glows settle over
     * `durationMs`, the length of the week.
     */
    lightWeek: (days, durationMs) => {
      if (!isActive) {
        return;
      }

      cancelAll();
      days.forEach(({ cell, strength }) => {
        const animation = cell.animate(reducedMotion ? calmKeyframes(strength) : glowKeyframes(strength), {
          duration: Math.max(durationMs, 250),
          easing: 'ease-in-out',
        });

        lit.set(cell, animation);
        animation.addEventListener('finish', () => {
          if (lit.get(cell) === animation) {
            lit.delete(cell);
          }
        });
      });
    },
    pause: () => lit.forEach((animation) => animation.pause()),
    resume: () => lit.forEach((animation) => animation.play()),
    /** Puts every cell back as it was, at once, and lights nothing more. */
    clear: () => {
      isActive = false;
      cancelAll();
    },
    get litCount() {
      return lit.size;
    },
  };
};
