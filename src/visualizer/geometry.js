// Where the calendar's week columns are, measured from the layout as it is now.
//
// Cells can be fractions of a pixel wide (browser zoom, a fluid layout), so everything is measured
// with getBoundingClientRect and never rounded: rounded offsets would drift across 53 columns and
// leave the playhead visibly off by the end of the year.

const DAYS_PER_WEEK = 7;

/**
 * Measures the columns of `cells` (`cells[week][weekday]`, null for padding) in the coordinates of
 * `container`'s scrollable content, which is where an absolutely positioned child of it goes.
 *
 * @returns {{ lefts: number[], step: number, top: number, height: number }} `lefts[week]` is the
 *   left edge of the week's cells, `step` the distance from one column to the next, and `top`
 *   and `height` the span from the top of the first row to the bottom of the last.
 */
export const measureColumns = (container, cells) => {
  const box = container.getBoundingClientRect();
  const originX = box.left + container.clientLeft - container.scrollLeft;
  const originY = box.top + container.clientTop - container.scrollTop;
  const rects = cells.map((week) => week.map((cell) => cell?.getBoundingClientRect() ?? null));
  const lefts = rects.map((week) => {
    const rect = week.find(Boolean);

    return rect ? rect.left - originX : null;
  });

  // Padding weeks have no cells; they can only be the first or last, so fill them from a
  // neighbour once the step is known.
  const known = lefts.map((left, week) => [week, left]).filter(([, left]) => left !== null);
  const firstRect = rects.flat().find(Boolean);
  let step = firstRect ? firstRect.width : 0;

  if (known.length >= 2) {
    const [firstWeek, firstLeft] = known[0];
    const [lastWeek, lastLeft] = known.at(-1);

    // Averaged across the year, so it is right on average, whatever the rounding of each column.
    step = (lastLeft - firstLeft) / (lastWeek - firstWeek);
  }

  const filled = lefts.map((left, week) => {
    if (left !== null || known.length === 0) {
      return left ?? 0;
    }

    const [nearestWeek, nearestLeft] = known.reduce((best, entry) =>
      Math.abs(entry[0] - week) < Math.abs(best[0] - week) ? entry : best,
    );

    return nearestLeft + (week - nearestWeek) * step;
  });

  const rowTops = rects.flat().filter(Boolean).map((rect) => rect.top - originY);
  const rowBottoms = rects.flat().filter(Boolean).map((rect) => rect.bottom - originY);
  const top = rowTops.length ? Math.min(...rowTops) : 0;
  const bottom = rowBottoms.length ? Math.max(...rowBottoms) : 0;

  return { lefts: filled, step, top, height: bottom - top };
};

/**
 * Where the playhead is at `slot` (fractional, one slot per day): it crosses each week's column
 * while that week's days play, so it reaches each day's cell as its note sounds.
 */
export const xAtSlot = ({ lefts, step }, slot) => {
  if (lefts.length === 0) {
    return 0;
  }

  const weekPosition = Math.max(slot, 0) / DAYS_PER_WEEK;
  const week = Math.min(Math.floor(weekPosition), lefts.length - 1);

  return lefts[week] + (weekPosition - week) * step;
};

/** Where the playhead sits for `slot` when motion is reduced: on the week's column, no sweep. */
export const xAtWeek = ({ lefts }, slot) =>
  lefts.length ? lefts[Math.min(Math.floor(Math.max(slot, 0) / DAYS_PER_WEEK), lefts.length - 1)] : 0;
