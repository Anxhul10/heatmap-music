// The one element added over the calendar: a thin purple bar that marks how far the song has got.
// It travels smoothly across each week, from that week's left edge to the next, as the calendar
// visualizer moves it from the audio clock on every frame. With reduced motion it jumps from edge
// to edge instead. It has no CSS transition: every position comes from the audio clock, so nothing
// can lag behind or drift from the music.
//
// At each week's edge it sits in the gap before the column, narrower than the gap. Between edges
// it crosses the playing week's column, covering a strip the bar's width at any moment, and it
// ignores the pointer, so the cells under it stay clickable. It has no glow: a halo would tint the
// neighbouring cells, including days without contributions.
//
// It lives in the calendar's scroll container, so it scrolls with the cells, and is styled through
// the CSSOM, which the page's Content Security Policy doesn't restrict.

// GitHub's own purple (Primer's "done" colour), which has light and dark variants.
export const PLAYHEAD_COLOUR = 'var(--fgColor-done, #8957e5)';
const MAX_WIDTH = 2;
const MIN_WIDTH = 1;
// Clear space kept between the bar and the cells on either side, in total.
const CLEARANCE = 1;

/**
 * @param {{ container: HTMLElement }} options `container` is the calendar's scroll container. It
 *   is made the playhead's containing block while the playhead exists.
 */
export const createPlayhead = ({ container }) => {
  const element = container.ownerDocument.createElement('div');
  const originalPosition = container.style.position;
  const needsPosition = getComputedStyle(container).position === 'static';
  let width = MAX_WIDTH;

  element.setAttribute('aria-hidden', 'true');
  element.dataset.contributionMusic = 'playhead';
  Object.assign(element.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${width}px`,
    height: '0',
    borderRadius: '1px',
    background: PLAYHEAD_COLOUR,
    pointerEvents: 'none',
    zIndex: '3',
    willChange: 'transform',
  });

  if (needsPosition) {
    container.style.position = 'relative';
  }

  container.append(element);

  return {
    element,
    /**
     * Spans the seven rows, from measureColumns' layout, and fits the bar in the gap between
     * columns, leaving a little clear space on either side.
     */
    setBounds: ({ top, height, step, cellWidth }) => {
      width = Math.min(Math.max(step - cellWidth - CLEARANCE, MIN_WIDTH), MAX_WIDTH);
      Object.assign(element.style, { top: `${top}px`, height: `${height}px`, width: `${width}px` });
    },
    /** Centres the bar on `x` (a week's edge, or between two), and keeps it in view. */
    moveTo: ({ x }) => {
      element.style.transform = `translateX(${x - width / 2}px)`;

      if (container.scrollWidth > container.clientWidth) {
        container.scrollLeft = x - container.clientWidth / 2;
      }
    },
    remove: () => {
      element.remove();

      if (needsPosition) {
        container.style.position = originalPosition;
      }
    },
  };
};
