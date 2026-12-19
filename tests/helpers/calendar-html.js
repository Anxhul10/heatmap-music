// Builds calendar markup in the shape GitHub serves (see src/content/github-calendar.js), for
// cases the captured fixtures don't cover. Days are given in date order from `start`.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const MS_PER_DAY = 86_400_000;

const addDays = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * MS_PER_DAY).toISOString().slice(0, 10);

export const defaultTooltip = ({ count, date }) =>
  count === 0 ? `No contributions on ${date}.` : `${count} contribution${count === 1 ? '' : 's'} on ${date}.`;

export const calendarHtml = ({
  start,
  days,
  tooltip = defaultTooltip,
  total = days.reduce((sum, { count = 0 }) => sum + count, 0),
}) => {
  const padding = new Date(`${start}T00:00:00Z`).getUTCDay();
  const weekCount = Math.ceil((padding + days.length) / 7);
  const rows = [];
  const tooltips = [];

  for (let weekday = 0; weekday < 7; weekday += 1) {
    const cells = ['<td class="ContributionCalendar-label"><span>Day</span></td>'];

    for (let week = 0; week < weekCount; week += 1) {
      const index = week * 7 + weekday - padding;
      const day = days[index];

      if (!day) {
        cells.push('<td></td>');
      } else {
        const date = addDays(start, index);
        const id = `contribution-day-component-${weekday}-${week}`;
        const text = tooltip({ ...day, count: day.count ?? 0, date });

        cells.push(
          `<td tabindex="0" data-ix="${week}" data-date="${date}" id="${id}" data-level="${day.level}" role="gridcell" class="ContributionCalendar-day"></td>`,
        );

        if (text !== null) {
          tooltips.push(`<tool-tip for="${id}" popover="manual" class="sr-only">${text}</tool-tip>`);
        }
      }
    }

    rows.push(`<tr>${cells.join('')}</tr>`);
  }

  return `
    <div class="js-yearly-contributions">
      <h2 id="js-contribution-activity-description">${total.toLocaleString('en-US')} contributions in the last year</h2>
      <div class="js-calendar-graph">
        <div style="overflow-x: auto">
          <table class="ContributionCalendar-grid js-calendar-graph-table" role="grid">
            <thead><tr><td></td></tr></thead>
            <tbody>${rows.join('')}</tbody>
          </table>
          ${tooltips.join('')}
        </div>
      </div>
    </div>`;
};

// A day per level, with plausible counts.
export const day = (level, count = [0, 1, 4, 8, 15][level]) => ({ level, count });

export const loadFixture = (name) =>
  readFileSync(resolve(import.meta.dirname, '../fixtures', name), 'utf8');
