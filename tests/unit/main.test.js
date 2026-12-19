import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { start } from '../../src/content/main.js';
import { createAudioEngine } from '../../src/music/audio-engine.js';
import { loadFixture } from '../helpers/calendar-html.js';
import { createFakeAudio, createManualTimers } from '../helpers/fake-audio.js';
import { createFakeResizeObserver, installFakeAnimations, mockReducedMotion, openShadowRoots } from '../helpers/fake-dom.js';

// The extension as a whole on a page, through GitHub's lazy loading, year switches, navigation
// and page lifecycle.
describe('start', () => {
  let audio;
  let timers;
  let animations;
  let stop;

  const hosts = () => [...document.querySelectorAll('[data-contribution-music="controls"]')];
  const playheads = () => document.querySelectorAll('[data-contribution-music="playhead"]');
  const clickPlay = (host = hosts()[0]) => host.shadowRoot.querySelector('.toggle').click();
  const context = () => audio.instances.at(-1);
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const playFor = (seconds) => {
    const end = context().currentTime + seconds;

    while (context().currentTime < end) {
      context().currentTime += 0.05;
      timers.runIntervals();
      timers.runFrames();
    }
  };

  const startExtension = (options = {}) => {
    stop = start({
      root: document.body,
      engine: createAudioEngine({ AudioContextClass: audio.AudioContextClass }),
      stylesheetUrl: null,
      timers,
      ResizeObserverClass: createFakeResizeObserver().ResizeObserverClass,
      ...options,
    });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    openShadowRoots();
    mockReducedMotion(false);
    document.body.innerHTML = '';
    audio = createFakeAudio();
    timers = createManualTimers();
    animations = installFakeAnimations();
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    stop?.();
    stop = null;
    vi.useRealTimers();
  });

  it('adds a player to a calendar that loads after the page, as GitHub lazy-loads it', async () => {
    startExtension();
    document.body.innerHTML = loadFixture('last-year.html');
    await settle();

    expect(hosts()).toHaveLength(1);
    expect(console.debug).toHaveBeenCalledWith('[contribution-music]', 'Found a contribution calendar.', {
      weeks: 53,
      days: 371,
      activeDays: expect.any(Number),
      from: '2025-12-14',
      to: '2026-12-19',
      counts: 3940,
    });
  });

  it('warns once about a calendar it does not recognize, and adds nothing', async () => {
    document.body.innerHTML = '<table class="ContributionCalendar-grid"><tbody><tr><td></td></tr></tbody></table>';
    startExtension();
    document.body.append(document.createElement('p'));
    await settle();

    expect(console.warn).toHaveBeenCalledOnce();
    expect(console.warn.mock.calls[0][1]).toMatch(/unrecognized contribution calendar. Expected 7 weekday rows/);
    expect(hosts()).toHaveLength(0);
  });

  it('adds nothing when the browser has no Web Audio', () => {
    document.body.innerHTML = loadFixture('last-year.html');
    startExtension({ engine: createAudioEngine({ AudioContextClass: null }) });

    expect(hosts()).toHaveLength(0);
    expect(console.warn).toHaveBeenCalledWith('[contribution-music]', expect.stringMatching(/Web Audio/));
  });

  describe('while a song plays', () => {
    beforeEach(async () => {
      document.body.innerHTML = loadFixture('last-year.html');
      startExtension();
      clickPlay();
      await settle();
      playFor(1);
    });

    it('is playing', () => {
      expect(hosts()[0].dataset.state).toBe('playing');
      expect(playheads()).toHaveLength(1);
      expect(animations.inEffect().length).toBeGreaterThan(0);
    });

    it('swaps to an idle player when the calendar is replaced, as switching years does', async () => {
      const section = document.querySelector('.js-yearly-contributions');
      const replacement = document.createElement('div');

      replacement.innerHTML = loadFixture('year-2024.html');
      section.replaceWith(replacement.firstElementChild ?? replacement);
      await settle();

      expect(hosts()).toHaveLength(1);
      expect(hosts()[0].dataset.state).toBe('idle');
      expect(playheads()).toHaveLength(0);
      expect(animations.inEffect()).toHaveLength(0);
      expect(timers.intervalCount + timers.frameCount).toBe(0);
    });

    it('stops and frees the audio when navigating to a page without a calendar', async () => {
      document.body.innerHTML = '<main>Repositories</main>';
      await settle();

      expect(timers.intervalCount + timers.frameCount).toBe(0);
      expect(context().state).toBe('closed');
      expect(animations.inEffect()).toHaveLength(0);
    });

    it('takes its UI out before Turbo caches the page, and adds it back on the next render', async () => {
      document.dispatchEvent(new Event('turbo:before-cache'));
      await settle();

      expect(hosts()).toHaveLength(0);
      expect(playheads()).toHaveLength(0);

      document.dispatchEvent(new Event('turbo:render'));
      await settle();
      expect(hosts()).toHaveLength(1);
      expect(hosts()[0].dataset.state).toBe('idle');
    });

    it('stops and frees the audio when the page is hidden for good, keeping the player', async () => {
      window.dispatchEvent(new Event('pagehide'));
      await settle();

      expect(hosts()).toHaveLength(1);
      expect(hosts()[0].dataset.state).toBe('idle');
      expect(context().state).toBe('closed');

      // Back from the back-forward cache, it plays again on a new audio context.
      clickPlay();
      await settle();
      expect(hosts()[0].dataset.state).toBe('playing');
      expect(audio.instances).toHaveLength(2);
    });
  });

  it('plays only one calendar at a time', async () => {
    const html = loadFixture('last-year.html');

    document.body.innerHTML = `<div id="a">${html}</div><div id="b">${html}</div>`;
    startExtension();
    const [first, second] = hosts();

    clickPlay(first);
    await settle();
    clickPlay(second);
    await settle();

    expect(first.dataset.state).toBe('idle');
    expect(second.dataset.state).toBe('playing');
    expect(playheads()).toHaveLength(1);
  });

  it('can be started and stopped repeatedly without piling up', async () => {
    document.body.innerHTML = loadFixture('last-year.html');

    for (let round = 0; round < 3; round += 1) {
      startExtension();
      expect(hosts()).toHaveLength(1);
      stop();
    }

    stop = null;
    expect(hosts()).toHaveLength(0);

    // Stopped for good: new calendars and page events are ignored.
    document.body.innerHTML = loadFixture('year-2024.html');
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(hosts()).toHaveLength(0);
  });
});
