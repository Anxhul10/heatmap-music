import { CALENDAR_SELECTOR, readCalendar } from './github-calendar.js';
import { watchCalendars } from './calendar-watcher.js';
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

const setUpCalendar = (table) => {
  const result = readCalendar(table);

  if (!result.ok) {
    // Logged, not thrown: an unrecognized calendar just gets no player.
    log.warn(`Not adding a player: unrecognized contribution calendar. ${result.reason}`);
    return undefined;
  }

  log.debug('Found a contribution calendar.', summarize(result.calendar));

  // The player is mounted here in phase 4. Until then there is nothing to clean up.
  return undefined;
};

/** Starts the extension on the page. Returns a function that stops it and cleans up. */
export const start = ({ root = document.documentElement } = {}) =>
  watchCalendars({ root, selector: CALENDAR_SELECTOR, onCalendar: setUpCalendar });
