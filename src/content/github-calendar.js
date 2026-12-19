// Reads GitHub's contribution calendar into plain data, and refuses any calendar whose markup it
// can't vouch for. Everything this extension knows about GitHub's calendar markup lives here.
//
// As served in December 2026, the calendar is a table whose 7 body rows are weekdays and whose
// columns are weeks:
//
//   table.ContributionCalendar-grid > tbody > tr  (one per weekday, Sunday first)
//     td.ContributionCalendar-label               (the weekday label)
//     td.ContributionCalendar-day[data-date][data-level][data-ix][id]   (a day; data-ix = week)
//     td                                          (padding before the first or after the last day)
//
// Exact counts only appear as tooltip text ("8 contributions on December 14th."), in <tool-tip
// for="<day id>"> elements. They sit inside the rows in the served HTML, so the parser moves them
// out of the table, and they are looked up by id instead.

export const CALENDAR_SELECTOR = 'table.ContributionCalendar-grid';
export const DAYS_IN_WEEK = 7;
export const MAX_LEVEL = 4;

const DAY_CLASS = 'ContributionCalendar-day';
const LABEL_CLASS = 'ContributionCalendar-label';
const CONTAINER_SELECTOR = '.js-yearly-contributions';
const TOTAL_SELECTOR = '#js-contribution-activity-description';
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

// Days since the epoch for a valid YYYY-MM-DD date, or null. Validates the date, so 2026-02-30
// doesn't pass for March 2nd.
const dayNumber = (iso) => {
  const match = ISO_DATE.exec(iso ?? '');

  if (!match) {
    return null;
  }

  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }

  return date.getTime() / MS_PER_DAY;
};

const readNumber = (digits) => Number(digits.replaceAll(',', ''));

// The count in a day's tooltip, or null when the text isn't in the expected English form.
export const parseCount = (text) => {
  const normalized = (text ?? '').trim().replace(/\s+/g, ' ');

  if (/^No contributions\b/i.test(normalized)) {
    return 0;
  }

  const match = /^(\d[\d,]*) contributions?\b/i.exec(normalized);

  return match ? readNumber(match[1]) : null;
};

// The total in the heading above the calendar ("3,940 contributions in the last year"), or null.
export const parseTotal = (text) => {
  const match = /(\d[\d,]*)\s+contributions?\b/i.exec(text ?? '');

  return match ? readNumber(match[1]) : null;
};

class InvalidCalendarError extends Error {}

const invalid = (message) => {
  throw new InvalidCalendarError(message);
};

// One array per weekday, of the cells after the row's label: a day or padding per week.
const readRows = (table) => {
  const rows = [...table.querySelectorAll(':scope > tbody > tr')];

  if (rows.length !== DAYS_IN_WEEK) {
    invalid(`Expected ${DAYS_IN_WEEK} weekday rows, found ${rows.length}.`);
  }

  const slots = rows.map((row) =>
    [...row.querySelectorAll(':scope > td')].filter((cell) => !cell.classList.contains(LABEL_CLASS)),
  );
  const weekCount = slots[0].length;

  if (weekCount === 0 || slots.some((row) => row.length !== weekCount)) {
    invalid('Weekday rows have different numbers of weeks.');
  }

  return slots;
};

const readDay = (cell, week, weekday) => {
  const { date, level: levelText, ix } = cell.dataset;
  const number = dayNumber(date);
  const level = Number(levelText);

  if (number === null) {
    invalid(`Week ${week}, weekday ${weekday} has an invalid date "${date}".`);
  }

  if (levelText === undefined || !Number.isInteger(level) || level < 0 || level > MAX_LEVEL) {
    invalid(`${date} has an invalid level "${levelText}".`);
  }

  if (ix !== undefined && Number(ix) !== week) {
    invalid(`${date} is in week ${week} but says it is in week ${ix}.`);
  }

  return { date, level, number };
};

// Transposes the weekday rows into weeks, checking that the days run on one after another, down
// each week and on to the next, with padding only before the first and after the last.
const readWeeks = (table) => {
  const slots = readRows(table);
  const weeks = [];
  const cells = [];
  let firstSlot = null;
  let lastSlot = null;
  let dayCount = 0;
  let startNumber = null;

  for (let week = 0; week < slots[0].length; week += 1) {
    const days = [];
    const weekCells = [];

    for (let weekday = 0; weekday < DAYS_IN_WEEK; weekday += 1) {
      const cell = slots[weekday][week];
      const slot = week * DAYS_IN_WEEK + weekday;

      if (!cell.classList.contains(DAY_CLASS)) {
        if (cell.dataset.date !== undefined) {
          invalid(`Week ${week}, weekday ${weekday} has a date but is not a day.`);
        }

        days.push({ date: null, level: 0 });
        weekCells.push(null);
      } else {
        const { date, level, number } = readDay(cell, week, weekday);

        startNumber ??= number - slot;

        if (number - slot !== startNumber) {
          invalid(`${date} is out of order.`);
        }

        firstSlot ??= slot;
        lastSlot = slot;
        dayCount += 1;
        days.push({ date, level });
        weekCells.push(cell);
      }
    }

    weeks.push(days);
    cells.push(weekCells);
  }

  if (dayCount === 0) {
    invalid('The calendar has no days.');
  }

  if (dayCount !== lastSlot - firstSlot + 1) {
    invalid('The calendar has padding between days.');
  }

  return { weeks, cells };
};

// Exact counts, by day cell, if every day has one and they agree with the levels and the total.
// Otherwise null, with the reason, since partial or doubtful counts would skew the music.
const readCounts = (table, cells) => {
  const root = table.closest(CONTAINER_SELECTOR) ?? table.ownerDocument;
  const tooltips = new Map(
    [...root.querySelectorAll('tool-tip[for]')].map((tooltip) => [tooltip.getAttribute('for'), tooltip.textContent]),
  );
  const counts = new Map();
  let sum = 0;

  for (const cell of cells.flat()) {
    if (cell) {
      const count = cell.id ? parseCount(tooltips.get(cell.id)) : null;
      const level = Number(cell.dataset.level);

      if (count === null) {
        return { counts: null, issue: `No readable count for ${cell.dataset.date}.` };
      }

      if ((count === 0) !== (level === 0)) {
        return { counts: null, issue: `${cell.dataset.date} has ${count} contributions at level ${level}.` };
      }

      counts.set(cell, count);
      sum += count;
    }
  }

  const total = parseTotal(root.querySelector(TOTAL_SELECTOR)?.textContent);

  if (total !== null && total !== sum) {
    return { counts: null, issue: `Day counts add up to ${sum}, but the heading says ${total}.` };
  }

  return { counts, issue: null };
};

/**
 * The legend beside the calendar ("Less ■■■■■ More"), where the player goes, or null if it
 * isn't where it is expected: the element that holds all five legend squares.
 */
export const findLegend = (table) => {
  const root = table.closest(CONTAINER_SELECTOR);
  const first = root?.querySelector('#contribution-graph-legend-level-0');
  const legend = first?.parentElement;

  return legend?.querySelector(`#contribution-graph-legend-level-${MAX_LEVEL}`) ? legend : null;
};

/** The section holding the calendar, its heading and its legend, or the table's grandparent. */
export const findCalendarSection = (table) => table.closest(CONTAINER_SELECTOR) ?? table.parentElement?.parentElement ?? table;

/** The element that scrolls the calendar sideways on narrow screens: the table's parent. */
export const findScroller = (table) => table.parentElement;

/**
 * Reads a contribution calendar table.
 *
 * On success, `calendar.weeks[week][weekday]` is `{ date, level, count }`: `date` is "YYYY-MM-DD",
 * or null for padding; `level` is GitHub's 0–4 shade; `count` is the exact number of
 * contributions, or null for every day when exact counts aren't reliably available (padding then
 * counts 0). `cells` has the same shape, holding each day's element, or null for padding.
 *
 * @returns {{ ok: true, calendar: { weeks, hasCounts: boolean, countIssue: string|null }, cells }
 *   | { ok: false, reason: string }}
 */
export const readCalendar = (table) => {
  try {
    const { weeks, cells } = readWeeks(table);
    const { counts, issue } = readCounts(table, cells);
    const hasCounts = counts !== null;

    weeks.forEach((days, week) =>
      days.forEach((day, weekday) => {
        const cell = cells[week][weekday];

        day.count = hasCounts ? (cell ? counts.get(cell) : 0) : null;
      }),
    );

    return { ok: true, calendar: { weeks, hasCounts, countIssue: issue }, cells };
  } catch (error) {
    if (error instanceof InvalidCalendarError) {
      return { ok: false, reason: error.message };
    }

    throw error;
  }
};
