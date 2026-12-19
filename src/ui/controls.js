// The player's controls, beside the calendar's legend. They live in a shadow root, so GitHub's
// styles can't reach in and ours can't leak out; GitHub's colour variables still inherit through,
// so the controls follow its light, dark and high-contrast themes.
//
// The stylesheet is the extension's own file, loaded with <link>, so no inline styles are needed.
// If the page ever refuses it, the same CSS is fetched and inlined instead (see loadStyles).
//
// The controls only report clicks; what they do is up to the caller.

const SVG_NS = 'http://www.w3.org/2000/svg';
const ICONS = {
  play: [['path', { d: 'M4.5 2.8v10.4a.5.5 0 0 0 .76.43l8.4-5.2a.5.5 0 0 0 0-.86l-8.4-5.2a.5.5 0 0 0-.76.43Z' }]],
  pause: [
    ['rect', { x: 3.5, y: 2.5, width: 3, height: 11, rx: 0.75 }],
    ['rect', { x: 9.5, y: 2.5, width: 3, height: 11, rx: 0.75 }],
  ],
  stop: [['rect', { x: 3.5, y: 3.5, width: 9, height: 9, rx: 1.25 }]],
  volume: [['path', { d: 'M7.6 2.2 4.3 5H2a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.3l3.3 2.8a.6.6 0 0 0 1-.46V2.66a.6.6 0 0 0-1-.46ZM11 5.2a.75.75 0 0 1 1.06.05 4.1 4.1 0 0 1 0 5.5.75.75 0 1 1-1.11-1A2.6 2.6 0 0 0 11 6.26a.75.75 0 0 1 0-1.06Z' }]],
};

const LABELS = {
  idle: 'Play contribution song',
  starting: 'Starting…',
  playing: 'Pause contribution song',
  paused: 'Resume contribution song',
};

const ANNOUNCEMENTS = {
  playing: 'Playing',
  paused: 'Paused',
};

export const formatTime = (seconds) => {
  const whole = Math.max(0, Math.floor(seconds));

  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
};

const icon = (document, name) => {
  const svg = document.createElementNS(SVG_NS, 'svg');

  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  ICONS[name].forEach(([tag, attributes]) => {
    const shape = document.createElementNS(SVG_NS, tag);

    Object.entries(attributes).forEach(([key, value]) => shape.setAttribute(key, String(value)));
    svg.append(shape);
  });

  return svg;
};

const element = (document, tag, { className, attributes = {}, text } = {}) => {
  const node = document.createElement(tag);

  if (className) {
    node.className = className;
  }

  Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, String(value)));

  if (text !== undefined) {
    node.textContent = text;
  }

  return node;
};

// Hidden until the stylesheet has loaded, so unstyled buttons never flash up.
const loadStyles = (root, host, stylesheetUrl, fetchText) => {
  const reveal = () => host.style.removeProperty('visibility');

  if (!stylesheetUrl) {
    reveal();
    return;
  }

  const link = element(root.ownerDocument ?? host.ownerDocument, 'link', { attributes: { rel: 'stylesheet', href: stylesheetUrl } });

  host.style.visibility = 'hidden';
  link.addEventListener('load', reveal, { once: true });
  link.addEventListener(
    'error',
    () => {
      fetchText(stylesheetUrl)
        .then((css) => {
          const style = element(host.ownerDocument, 'style', { text: css });

          link.replaceWith(style);
        })
        .catch((error) => console.error('[contribution-music] Could not load the player styles.', error))
        .finally(reveal);
    },
    { once: true },
  );
  root.prepend(link);
};

/**
 * @param {{
 *   anchor: Element, placement?: 'prepend' | 'before',
 *   stylesheetUrl?: string|null, durationSeconds: number, volume: number,
 *   disabledReason?: string|null,
 *   onToggle: () => void, onStop: () => void, onVolume: (volume: number) => void,
 *   fetchText?: (url: string) => Promise<string>,
 * }} options The controls go first inside `anchor` (`prepend`), or just before it (`before`).
 */
export const createControls = ({
  anchor,
  placement = 'prepend',
  stylesheetUrl = null,
  durationSeconds,
  volume,
  disabledReason = null,
  onToggle,
  onStop,
  onVolume,
  fetchText = (url) => fetch(url).then((response) => response.text()),
}) => {
  const document = anchor.ownerDocument;
  const host = element(document, 'span', { attributes: { 'data-contribution-music': 'controls' } });
  const root = host.attachShadow({ mode: 'closed' });
  const group = element(document, 'div', {
    className: 'player',
    attributes: { role: 'group', 'aria-label': 'Contribution song' },
  });
  const toggle = element(document, 'button', { className: 'button toggle', attributes: { type: 'button' } });
  const stop = element(document, 'button', {
    className: 'button stop',
    attributes: { type: 'button', 'aria-label': 'Stop contribution song', title: 'Stop' },
  });
  const time = element(document, 'span', { className: 'time', attributes: { 'aria-hidden': 'true' } });
  const volumeLabel = element(document, 'label', { className: 'volume', attributes: { title: 'Volume' } });
  const slider = element(document, 'input', {
    attributes: { type: 'range', min: 0, max: 100, step: 5, 'aria-label': 'Volume' },
  });
  const message = element(document, 'span', { className: 'message' });
  const status = element(document, 'span', { className: 'visually-hidden', attributes: { role: 'status' } });
  let state = null;
  let shownSecond = null;
  let messageTimer = null;

  stop.append(icon(document, 'stop'));
  slider.value = String(Math.round(volume * 100));
  volumeLabel.append(icon(document, 'volume'), slider);
  group.append(toggle, stop, time, volumeLabel, message, status);
  root.append(group);
  loadStyles(root, host, stylesheetUrl, fetchText);

  const showTime = (elapsed) => {
    const second = Math.floor(elapsed);

    if (second !== shownSecond) {
      shownSecond = second;
      time.textContent = `${formatTime(elapsed)} / ${formatTime(durationSeconds)}`;
    }
  };

  const setState = (next) => {
    if (next === state) {
      return;
    }

    const previous = state;

    state = next;
    group.dataset.state = next;
    // Mirrored on the host, outside the closed shadow root, for page-level tests and diagnostics.
    host.dataset.state = next;
    toggle.replaceChildren(icon(document, next === 'playing' ? 'pause' : 'play'));
    toggle.setAttribute('aria-label', LABELS[next]);
    toggle.title = LABELS[next];
    toggle.setAttribute('aria-pressed', String(next === 'playing'));
    stop.disabled = next === 'idle' || next === 'starting';

    if (next === 'idle') {
      showTime(0);
    }

    if (ANNOUNCEMENTS[next]) {
      status.textContent = ANNOUNCEMENTS[next];
    } else if (next === 'idle' && previous && previous !== 'starting') {
      status.textContent = 'Stopped';
    }
  };

  toggle.addEventListener('click', () => onToggle());
  stop.addEventListener('click', () => {
    onStop();
    // Stop disables itself, so keep the keyboard user on the controls.
    toggle.focus();
  });
  slider.addEventListener('input', () => onVolume(Number(slider.value) / 100));

  setState('idle');

  if (disabledReason) {
    toggle.disabled = true;
    toggle.title = disabledReason;
    toggle.setAttribute('aria-label', `${LABELS.idle}: ${disabledReason}`);
    group.dataset.disabled = 'true';
    host.dataset.disabled = 'true';
    time.textContent = '';
  }

  if (placement === 'before') {
    anchor.before(host);
  } else {
    anchor.prepend(host);
  }

  return {
    host,
    setState,
    setProgress: ({ elapsed }) => showTime(elapsed),
    /** Shows a short message beside the controls, for a few seconds. */
    showMessage: (text, durationMs = 6000) => {
      clearTimeout(messageTimer);
      message.textContent = text;
      status.textContent = text;
      messageTimer = setTimeout(() => {
        message.textContent = '';
      }, durationMs);
    },
    destroy: () => {
      clearTimeout(messageTimer);
      host.remove();
    },
    // For tests: the closed shadow root isn't reachable from the page.
    get shadowRoot() {
      return root;
    },
  };
};
