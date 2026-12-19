import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createControls, formatTime } from '../../src/ui/controls.js';

describe('createControls', () => {
  let legend;
  let handlers;
  let controls;

  const root = () => controls.shadowRoot;
  const toggle = () => root().querySelector('.toggle');
  const stop = () => root().querySelector('.stop');
  const slider = () => root().querySelector('input[type="range"]');
  const time = () => root().querySelector('.time').textContent;
  const status = () => root().querySelector('[role="status"]').textContent;

  const create = (options = {}) =>
    createControls({ anchor: legend, durationSeconds: 46.4, volume: 0.7, ...handlers, ...options });

  beforeEach(() => {
    document.body.innerHTML = '<div id="legend"><span>Less</span><span>More</span></div>';
    legend = document.getElementById('legend');
    handlers = { onToggle: vi.fn(), onStop: vi.fn(), onVolume: vi.fn() };
    controls = create();
  });

  it('goes first in the legend, in a closed shadow root', () => {
    expect(legend.firstElementChild).toBe(controls.host);
    expect(controls.host.shadowRoot).toBeNull();
  });

  it('starts idle: a play button, a disabled stop button and the song length', () => {
    expect(toggle().getAttribute('aria-label')).toBe('Play contribution song');
    expect(toggle().getAttribute('aria-pressed')).toBe('false');
    expect(stop().disabled).toBe(true);
    expect(time()).toBe('0:00 / 0:46');
    expect(controls.host.dataset.state).toBe('idle');
  });

  it('labels every control for assistive technology', () => {
    expect(root().querySelector('[role="group"]').getAttribute('aria-label')).toBe('Contribution song');
    expect(stop().getAttribute('aria-label')).toBe('Stop contribution song');
    expect(slider().getAttribute('aria-label')).toBe('Volume');
    root().querySelectorAll('svg').forEach((svg) => expect(svg.getAttribute('aria-hidden')).toBe('true'));
  });

  it('uses real buttons, so they work from the keyboard', () => {
    expect(toggle().tagName).toBe('BUTTON');
    expect(toggle().type).toBe('button');
    expect(stop().type).toBe('button');
  });

  it('becomes a pause button while playing, and a resume button while paused', () => {
    controls.setState('playing');
    expect(toggle().getAttribute('aria-label')).toBe('Pause contribution song');
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(stop().disabled).toBe(false);
    expect(status()).toBe('Playing');

    controls.setState('paused');
    expect(toggle().getAttribute('aria-label')).toBe('Resume contribution song');
    expect(stop().disabled).toBe(false);
    expect(status()).toBe('Paused');
  });

  it('announces a stop, and resets the time', () => {
    controls.setState('playing');
    controls.setProgress({ elapsed: 12.7 });
    controls.setState('idle');

    expect(status()).toBe('Stopped');
    expect(time()).toBe('0:00 / 0:46');
  });

  it('shows the time as the song plays', () => {
    controls.setProgress({ elapsed: 61.2 });

    expect(time()).toBe('1:01 / 0:46');
  });

  it('reports clicks, and keeps focus on the controls when stop disables itself', () => {
    controls.setState('playing');
    toggle().click();
    stop().click();

    expect(handlers.onToggle).toHaveBeenCalledOnce();
    expect(handlers.onStop).toHaveBeenCalledOnce();
    expect(root().activeElement).toBe(toggle());
  });

  it('reports the volume, from 0 to 1', () => {
    expect(slider().value).toBe('70');
    slider().value = '25';
    slider().dispatchEvent(new Event('input'));

    expect(handlers.onVolume).toHaveBeenCalledWith(0.25);
  });

  it('shows a message for a while', () => {
    vi.useFakeTimers();
    controls.showMessage('Audio is blocked.', 1000);

    expect(root().querySelector('.message').textContent).toBe('Audio is blocked.');
    expect(status()).toBe('Audio is blocked.');
    vi.advanceTimersByTime(1000);
    expect(root().querySelector('.message').textContent).toBe('');
    vi.useRealTimers();
  });

  it('disables play, and says why, when there is nothing to play', () => {
    controls.destroy();
    controls = create({ disabledReason: 'Nothing to play' });

    expect(toggle().disabled).toBe(true);
    expect(toggle().title).toBe('Nothing to play');
    expect(controls.host.dataset.disabled).toBe('true');
  });

  it('goes before the anchor when asked', () => {
    controls.destroy();
    controls = create({ placement: 'before' });

    expect(legend.previousElementSibling).toBe(controls.host);
  });

  it('removes itself when destroyed', () => {
    controls.destroy();

    expect(document.querySelector('[data-contribution-music]')).toBeNull();
  });

  describe('styles', () => {
    it('loads the extension stylesheet, hidden until it has loaded', () => {
      controls.destroy();
      controls = create({ stylesheetUrl: 'moz-extension://id/src/ui/styles.css' });
      const link = root().querySelector('link[rel="stylesheet"]');

      expect(link.href).toBe('moz-extension://id/src/ui/styles.css');
      expect(controls.host.style.visibility).toBe('hidden');
      link.dispatchEvent(new Event('load'));
      expect(controls.host.style.visibility).toBe('');
    });

    it('inlines the same stylesheet if the page refuses the link', async () => {
      const fetchText = vi.fn().mockResolvedValue(':host { color: red; }');

      controls.destroy();
      controls = create({ stylesheetUrl: 'moz-extension://id/src/ui/styles.css', fetchText });
      root().querySelector('link').dispatchEvent(new Event('error'));
      await vi.waitFor(() => expect(controls.host.style.visibility).toBe(''));

      expect(fetchText).toHaveBeenCalledWith('moz-extension://id/src/ui/styles.css');
      expect(root().querySelector('style').textContent).toBe(':host { color: red; }');
      expect(root().querySelector('link')).toBeNull();
    });
  });
});

describe('formatTime', () => {
  it.each([
    [0, '0:00'],
    [9.99, '0:09'],
    [61, '1:01'],
    [-3, '0:00'],
  ])('formats %s seconds as %s', (seconds, text) => {
    expect(formatTime(seconds)).toBe(text);
  });
});
