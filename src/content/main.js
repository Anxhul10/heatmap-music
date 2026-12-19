import { CALENDAR_SELECTOR, readCalendar } from './github-calendar.js';
import { watchCalendars } from './calendar-watcher.js';
import { mountCalendarPlayer } from './calendar-player.js';
import { createAudioEngine } from '../music/audio-engine.js';
import { extensionUrl } from '../platform/extension.js';
import { log } from '../utils/log.js';

// A one-line description of a calendar, for the console.
export const summarize = ({ weeks, hasCounts, countIssue }) => {
  const days = weeks.flat().filter(({ date }) => date !== null);
  const active = days.filter(({ level }) => level > 0);

  return {
    weeks: weeks.length,
    days: days.length,
    activeDays: active.length,
    from: days[0]?.date ?? null,
    to: days.at(-1)?.date ?? null,
    counts: hasCounts ? days.reduce((total, { count }) => total + count, 0) : `unavailable (${countIssue})`,
  };
};

/**
 * Starts the extension on the page. Returns a function that stops it and cleans up.
 *
 * One audio engine serves the whole page, and only one calendar plays at a time. The engine's
 * audio context is closed whenever no calendar is left (after navigating away from a profile),
 * and when the page is hidden for good or put into the back-forward cache.
 */
export const start = ({
  root = document.documentElement,
  engine = createAudioEngine(),
  stylesheetUrl = extensionUrl('src/ui/styles.css'),
  timers,
  ResizeObserverClass,
} = {}) => {
  const players = new Set();
  let active = null;

  if (!engine.isSupported) {
    log.warn('Not adding players: this browser does not support the Web Audio API.');
    return () => {};
  }

  const releaseAudio = () => {
    engine.destroy().catch((error) => log.error('Could not close the audio context.', error));
  };

  const setUpCalendar = (table) => {
    const result = readCalendar(table);

    if (!result.ok) {
      // Logged, not thrown: an unrecognized calendar just gets no player.
      log.warn(`Not adding a player: unrecognized contribution calendar. ${result.reason}`);
      return undefined;
    }

    log.debug('Found a contribution calendar.', summarize(result.calendar));

    const player = mountCalendarPlayer({
      table,
      calendar: result.calendar,
      cells: result.cells,
      engine,
      stylesheetUrl,
      timers,
      ResizeObserverClass,
      onActivate: (handle) => {
        if (active && active !== handle) {
          active.stop();
        }

        active = handle;
      },
    });

    players.add(player);

    return () => {
      player.destroy();
      players.delete(player);

      if (players.size === 0) {
        active = null;
        releaseAudio();
      }
    };
  };

  const stopWatching = watchCalendars({ root, selector: CALENDAR_SELECTOR, onCalendar: setUpCalendar });
  const view = root.ownerDocument?.defaultView;
  // Leaving the page, or going into the back-forward cache: stop the music and free the audio.
  // If the page comes back from the cache, the players are still there, ready to play again.
  const onPageHide = () => {
    players.forEach((player) => player.stop());
    releaseAudio();
  };

  view?.addEventListener('pagehide', onPageHide);

  return () => {
    view?.removeEventListener('pagehide', onPageHide);
    stopWatching();
    releaseAudio();
  };
};
