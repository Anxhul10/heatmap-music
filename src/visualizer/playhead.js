// The one element added over the calendar: a frame around the week being played, which jumps to
// the next column the moment the next week starts. It doesn't slide: a slide would leave the frame
// behind the column whose chord is already sounding. It lives in the calendar's scroll container, so it
// scrolls with the cells, and is styled through the CSSOM, which the page's Content Security
// Policy doesn't restrict.

const BORDER = 2;
// How far the frame reaches above the first row and below the last.
const OVERHANG = 2;

/**
 * @param {{ container: HTMLElement, reducedMotion?: boolean }} options `container` is the
 *   calendar's scroll container. It is made the playhead's containing block while the playhead
 *   exists. With reduced motion, the frame has no glow.
 */
export const createPlayhead = ({ container, reducedMotion = false }) => {
  const element = container.ownerDocument.createElement('div');
  const originalPosition = container.style.position;
  const needsPosition = getComputedStyle(container).position === 'static';

  element.setAttribute('aria-hidden', 'true');
  element.dataset.contributionMusic = 'playhead';
  Object.assign(element.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: '0',
    height: '0',
    boxSizing: 'border-box',
    border: `${BORDER}px solid var(--fgColor-accent, #2f81f7)`,
    borderRadius: '4px',
    background: 'transparent',
    boxShadow: reducedMotion ? 'none' : '0 0 6px var(--fgColor-accent, #2f81f7)',
    pointerEvents: 'none',
    // Above the cells, including those raised by their glow.
    zIndex: '3',
    willChange: 'transform',
  });

  if (needsPosition) {
    container.style.position = 'relative';
  }

  container.append(element);

  return {
    element,
    /** Spans the rows: `top` and `height` as from measureColumns. */
    setBounds: ({ top, height }) => {
      Object.assign(element.style, { top: `${top - OVERHANG}px`, height: `${height + 2 * OVERHANG}px` });
    },
    /** Frames the column box `{ left, width }`, and keeps it in view if the calendar scrolls. */
    moveTo: ({ left, width }) => {
      element.style.width = `${width}px`;
      element.style.transform = `translateX(${left}px)`;

      if (container.scrollWidth > container.clientWidth) {
        container.scrollLeft = left + width / 2 - container.clientWidth / 2;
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
