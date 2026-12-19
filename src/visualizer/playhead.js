// The one element added over the calendar: a frame around the week being played, which jumps to
// the next column the moment the next week starts. It doesn't slide: a slide would leave the frame
// behind the column whose chord is already sounding.
//
// The frame only outlines the week. It is drawn entirely in the gaps around the column, never over
// a cell, and has no fill or glow, so the days inside it look exactly as GitHub draws them.
//
// It lives in the calendar's scroll container, so it scrolls with the cells, and is styled through
// the CSSOM, which the page's Content Security Policy doesn't restrict.

const MAX_BORDER = 1.5;
const MIN_BORDER = 0.5;

/**
 * @param {{ container: HTMLElement }} options `container` is the calendar's scroll container. It
 *   is made the playhead's containing block while the playhead exists.
 */
export const createPlayhead = ({ container }) => {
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
    borderStyle: 'solid',
    borderColor: 'var(--fgColor-accent, #2f81f7)',
    borderWidth: `${MAX_BORDER}px`,
    borderRadius: '3px',
    background: 'none',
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
     * Spans the rows, from measureColumns' layout. The border is as wide as half the gap between
     * cells, so it fills the gap around the column without reaching the cells.
     */
    setBounds: ({ top, height, step, cellWidth }) => {
      const border = Math.min(Math.max((step - cellWidth) / 2, MIN_BORDER), MAX_BORDER);

      Object.assign(element.style, {
        top: `${top - border}px`,
        height: `${height + 2 * border}px`,
        borderWidth: `${border}px`,
      });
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
