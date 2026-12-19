// Where the calendar's week columns are, measured from the layout as it is now.
//
// Cells can be fractions of a pixel wide (browser zoom, a fluid layout), so everything is measured
// with getBoundingClientRect and never rounded: rounded offsets would drift across 53 columns and
// leave the playhead visibly off by the end of the year.
//
// Cells may be mid-glow, which scales them up about their centres. So positions are taken from
// cell centres, which scaling doesn't move, and the cell size is the smallest measured, which is
// an unscaled cell's.

/**
 * Measures the columns of `cells` (`cells[week][weekday]`, null for padding) in the coordinates of
 * `container`'s scrollable content, which is where an absolutely positioned child of it goes.
 *
 * @returns {{ lefts: number[], step: number, cellWidth: number, top: number, height: number }}
 *   `lefts[week]` is the left edge of the week's cells, `step` the distance from one column to
 *   the next, `cellWidth` the width of a cell, and `top` and `height` the span from the top of the
 *   first row to the bottom of the last.
 */
export const measureColumns = (container, cells) => {
  const box = container.getBoundingClientRect();
  const originX = box.left + container.clientLeft - container.scrollLeft;
  const originY = box.top + container.clientTop - container.scrollTop;
  const rects = cells.map((week) => week.map((cell) => cell?.getBoundingClientRect() ?? null));
  const measured = rects.flat().filter(Boolean);
  const cellWidth = measured.length ? Math.min(...measured.map(({ width }) => width)) : 0;
  const cellHeight = measured.length ? Math.min(...measured.map(({ height }) => height)) : 0;
  const lefts = rects.map((week) => {
    const rect = week.find(Boolean);

    return rect ? rect.left + rect.width / 2 - cellWidth / 2 - originX : null;
  });

  // Padding weeks have no cells; they can only be the first or last, so fill them from a
  // neighbour once the step is known.
  const known = lefts.map((left, week) => [week, left]).filter(([, left]) => left !== null);
  let step = cellWidth;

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

  const centresY = measured.map((rect) => rect.top + rect.height / 2 - originY);
  const top = centresY.length ? Math.min(...centresY) - cellHeight / 2 : 0;
  const bottom = centresY.length ? Math.max(...centresY) + cellHeight / 2 : 0;

  return { lefts: filled, step, cellWidth, top, height: bottom - top };
};

/**
 * The left edge of week `week`'s column, for the playhead: the middle of the gap before the
 * column's cells, and how wide that gap is. Weeks past the end continue at the same step.
 *
 * @returns {{ x: number, gap: number }}
 */
export const columnEdge = ({ lefts, step, cellWidth }, week) => {
  const gap = Math.max(step - cellWidth, 0);

  if (lefts.length === 0) {
    return { x: 0, gap };
  }

  const index = Math.max(week, 0);
  const left = index < lefts.length ? lefts[index] : lefts.at(-1) + (index - lefts.length + 1) * step;

  return { x: left - gap / 2, gap };
};

/**
 * Where the playhead is at `position`, a fractional week (2.25 = a quarter of the way through week
 * 2): between week `floor(position)`'s left edge and the next week's, in proportion. It reaches
 * each week's edge just as that week starts, and the end of the last week as the song ends.
 */
export const edgeAtPosition = (layout, position) => {
  const week = Math.floor(Math.max(position, 0));
  const fraction = Math.max(position, 0) - week;
  const from = columnEdge(layout, week).x;
  const to = columnEdge(layout, week + 1).x;

  return { x: from + (to - from) * fraction };
};
