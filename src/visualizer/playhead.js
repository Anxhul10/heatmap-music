// The one element added over the calendar: a thin bar that sweeps across it as the song plays.
// It lives in the calendar's scroll container, so it scrolls with the cells, and is styled through
// the CSSOM, which the page's Content Security Policy doesn't restrict.

const WIDTH = 2;

/**
 * @param {{ container: HTMLElement, document?: Document }} options `container` is the calendar's
 *   scroll container. It is made the playhead's containing block while the playhead exists.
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
    width: `${WIDTH}px`,
    height: '0',
    borderRadius: `${WIDTH / 2}px`,
    background: 'var(--fgColor-accent, #2f81f7)',
    boxShadow: '0 0 6px var(--fgColor-accent, #2f81f7)',
    pointerEvents: 'none',
    // Above the cells, including one raised by its glow.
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
      Object.assign(element.style, { top: `${top}px`, height: `${height}px` });
    },
    /** Centres the playhead on `x`, and keeps it in view if the calendar scrolls. */
    moveTo: (x) => {
      element.style.transform = `translateX(${x - WIDTH / 2}px)`;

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
