// Calendars in the shape the calendar adapter returns, for tests that don't need markup.
const MS_PER_DAY = 86_400_000;
const FIRST_SUNDAY = Date.UTC(2026, 0, 4);

/**
 * `levels[week][weekday]` is a level, or null for padding. `counts`, when given, has the same
 * shape; otherwise the calendar has no exact counts.
 */
export const makeCalendar = (levels, counts = null) => ({
  hasCounts: counts !== null,
  countIssue: counts === null ? 'test calendar without counts' : null,
  weeks: levels.map((week, weekIndex) =>
    week.map((level, weekday) => {
      if (level === null) {
        return { date: null, level: 0, count: counts === null ? null : 0 };
      }

      return {
        date: new Date(FIRST_SUNDAY + (weekIndex * 7 + weekday) * MS_PER_DAY).toISOString().slice(0, 10),
        level,
        count: counts === null ? null : counts[weekIndex][weekday],
      };
    }),
  ),
});

export const weeksOf = (count, week) => Array.from({ length: count }, () => [...week]);

// A full year at one level.
export const uniformYear = (level) => makeCalendar(weeksOf(53, Array(7).fill(level)));
