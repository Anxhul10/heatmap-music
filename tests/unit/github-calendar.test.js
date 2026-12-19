import { beforeEach, describe, expect, it } from 'vitest';
import { CALENDAR_SELECTOR, parseCount, parseTotal, readCalendar } from '../../src/content/github-calendar.js';
import { calendarHtml, day, loadFixture } from '../helpers/calendar-html.js';

const MS_PER_DAY = 86_400_000;

const render = (html) => {
  document.body.innerHTML = html;

  return document.querySelector(CALENDAR_SELECTOR);
};

const read = (html) => readCalendar(render(html));
const realDays = (weeks) => weeks.flat().filter(({ date }) => date !== null);
const weekdayOf = (date) => new Date(`${date}T00:00:00Z`).getUTCDay();

// A week of days, Sunday to Saturday, starting on a Sunday.
const SUNDAY = '2026-11-01';
const MONDAY = '2026-11-02';

describe('readCalendar', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  describe('with a real calendar for the last year', () => {
    let result;

    beforeEach(() => {
      result = read(loadFixture('last-year.html'));
    });

    it('reads every week and day', () => {
      expect(result.ok).toBe(true);
      expect(result.calendar.weeks).toHaveLength(53);
      expect(result.calendar.weeks.every((week) => week.length === 7)).toBe(true);
      expect(realDays(result.calendar.weeks)).toHaveLength(371);
    });

    it('keeps the days in date order, a day apart, each on its own weekday', () => {
      const days = realDays(result.calendar.weeks);

      expect(days[0].date).toBe('2025-12-14');
      expect(days.at(-1).date).toBe('2026-12-19');
      days.slice(1).forEach(({ date }, index) => {
        expect(Date.parse(date) - Date.parse(days[index].date)).toBe(MS_PER_DAY);
      });
      result.calendar.weeks.forEach((week) =>
        week.forEach(({ date }, weekday) => {
          if (date) {
            expect(weekdayOf(date)).toBe(weekday);
          }
        }),
      );
    });

    it('reads exact counts that add up to the total in the heading', () => {
      const days = realDays(result.calendar.weeks);

      expect(result.calendar.hasCounts).toBe(true);
      expect(days.reduce((total, { count }) => total + count, 0)).toBe(3940);
      expect(days[0]).toEqual({ date: '2025-12-14', level: 1, count: 8 });
    });

    it('returns each day with its own cell', () => {
      result.cells.forEach((week, weekIndex) =>
        week.forEach((cell, weekday) => {
          expect(cell?.dataset.date ?? null).toBe(result.calendar.weeks[weekIndex][weekday].date);
        }),
      );
    });
  });

  describe('with a real calendar for a year that starts and ends mid-week', () => {
    let result;

    beforeEach(() => {
      result = read(loadFixture('year-2024.html'));
    });

    it('pads the first and last weeks', () => {
      const { weeks } = result.calendar;

      expect(result.ok).toBe(true);
      // 2024-01-01 was a Monday, and 2024-12-31 a Tuesday.
      expect(weeks[0][0]).toEqual({ date: null, level: 0, count: 0 });
      expect(weeks[0][1].date).toBe('2024-01-01');
      expect(weeks.at(-1)[2].date).toBe('2024-12-31');
      expect(weeks.at(-1).slice(3).every(({ date }) => date === null)).toBe(true);
      expect(result.cells[0][0]).toBeNull();
    });

    it('reads every day of the year', () => {
      const days = realDays(result.calendar.weeks);

      expect(days).toHaveLength(366);
      expect(days.reduce((total, { count }) => total + count, 0)).toBe(2892);
    });
  });

  it('reads a calendar without any contributions', () => {
    const result = read(calendarHtml({ start: SUNDAY, days: Array.from({ length: 14 }, () => day(0)) }));

    expect(result.ok).toBe(true);
    expect(result.calendar.hasCounts).toBe(true);
    expect(realDays(result.calendar.weeks).every(({ level, count }) => level === 0 && count === 0)).toBe(true);
  });

  describe('when exact counts are not reliable', () => {
    const days = [day(1), day(4), day(0), day(2), day(3), day(0), day(1)];

    it.each([
      ['a tooltip is missing', { tooltip: ({ date, count }) => (date === '2026-11-03' ? null : `${count} contributions on ${date}.`) }],
      ['a tooltip is in another language', { tooltip: ({ count }) => `${count} Beiträge` }],
      ['a count disagrees with its level', { tooltip: () => '0 contributions on a day.' }],
      ['the counts do not add up to the total', { total: 999 }],
    ])('falls back to levels when %s', (_, options) => {
      const result = read(calendarHtml({ start: SUNDAY, days, ...options }));

      expect(result.ok).toBe(true);
      expect(result.calendar.hasCounts).toBe(false);
      expect(result.calendar.countIssue).toEqual(expect.any(String));
      expect(result.calendar.weeks[0].map(({ level }) => level)).toEqual([1, 4, 0, 2, 3, 0, 1]);
      expect(result.calendar.weeks.flat().every(({ count }) => count === null)).toBe(true);
    });
  });

  describe('refuses a calendar it cannot vouch for', () => {
    const week = () => Array.from({ length: 7 }, () => day(1));

    const tamper = (change) => {
      const table = render(calendarHtml({ start: MONDAY, days: [...week(), ...week()] }));

      change(table);

      return readCalendar(table);
    };

    it.each([
      ['a weekday row is missing', (table) => table.querySelectorAll('tbody tr')[6].remove()],
      ['a row has an extra week', (table) => table.querySelectorAll('tbody tr')[2].append(document.createElement('td'))],
      [
        'two days are swapped',
        (table) => {
          const [a, b] = table.querySelectorAll('td[data-date]');
          [a.dataset.date, b.dataset.date] = [b.dataset.date, a.dataset.date];
        },
      ],
      ['a date is not a real date', (table) => { table.querySelector('td[data-date]').dataset.date = '2026-02-30'; }],
      ['a level is out of range', (table) => { table.querySelector('td[data-date]').dataset.level = '5'; }],
      ['a level is missing', (table) => { delete table.querySelector('td[data-date]').dataset.level; }],
      ['a day says it is in another week', (table) => { table.querySelector('td[data-date]').dataset.ix = '7'; }],
      [
        'a day in the middle is padding',
        (table) => {
          const cell = table.querySelectorAll('tbody tr')[3].querySelectorAll('td')[2];
          cell.replaceWith(document.createElement('td'));
        },
      ],
      [
        'it has no days at all',
        (table) => table.querySelectorAll('td[data-date]').forEach((cell) => cell.replaceWith(document.createElement('td'))),
      ],
    ])('when %s', (_, change) => {
      const result = tamper(change);

      expect(result.ok).toBe(false);
      expect(result.reason).toEqual(expect.any(String));
    });

    it('accepts the untampered calendar', () => {
      expect(tamper(() => {}).ok).toBe(true);
    });
  });
});

describe('parseCount', () => {
  it.each([
    ['No contributions on December 19th.', 0],
    ['1 contribution on December 18th.', 1],
    ['15 contributions on December 17th.', 15],
    ['1,234 contributions on May 1st.', 1234],
    ['  8\n contributions on May 2nd. ', 8],
    ['Keine Beiträge am 19. Dezember.', null],
    ['', null],
    [undefined, null],
  ])('reads %j as %j', (text, count) => {
    expect(parseCount(text)).toBe(count);
  });
});

describe('parseTotal', () => {
  it('reads the total from the heading', () => {
    expect(parseTotal('\n  3,940\n  contributions\n  in the last year\n')).toBe(3940);
  });

  it('returns null without a total', () => {
    expect(parseTotal('Contribution activity')).toBeNull();
  });
});
