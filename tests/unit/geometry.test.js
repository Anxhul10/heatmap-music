import { describe, expect, it } from 'vitest';
import { columnBox, measureColumns } from '../../src/visualizer/geometry.js';
import { layOutCalendar } from '../helpers/fake-dom.js';

const makeCells = (weeks, padding = () => false) =>
  Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (__, weekday) => (padding(week, weekday) ? null : document.createElement('td'))),
  );

const container = () => {
  const element = document.createElement('div');

  Object.defineProperties(element, {
    clientLeft: { value: 0 },
    clientTop: { value: 0 },
    scrollLeft: { value: 0, writable: true },
    scrollTop: { value: 0, writable: true },
  });
  return element;
};

describe('measureColumns', () => {
  it('measures fractional columns without rounding, so the last week is not adrift', () => {
    const box = container();
    const cells = makeCells(53);
    const { originX, firstLeft, pitch } = layOutCalendar(box, cells);
    const layout = measureColumns(box, cells);

    expect(layout.lefts[0]).toBeCloseTo(firstLeft - originX, 9);
    expect(layout.lefts[52]).toBeCloseTo(firstLeft - originX + 52 * pitch, 9);
    expect(layout.step).toBeCloseTo(pitch, 9);
    expect(layout.cellWidth).toBeCloseTo(10.4, 9);
  });

  it('spans from the top of the first row to the bottom of the last', () => {
    const box = container();
    const cells = makeCells(3);
    const { originY, top, pitch, cellSize } = layOutCalendar(box, cells);
    const layout = measureColumns(box, cells);

    expect(layout.top).toBeCloseTo(top - originY);
    expect(layout.height).toBeCloseTo(6 * pitch + cellSize);
  });

  it('measures a partial first week from the days it has', () => {
    const box = container();
    // The year starts on a Thursday.
    const cells = makeCells(5, (week, weekday) => week === 0 && weekday < 4);
    const { originX, firstLeft } = layOutCalendar(box, cells);

    expect(measureColumns(box, cells).lefts[0]).toBeCloseTo(firstLeft - originX);
  });

  it('places a week of nothing but padding a step from its neighbour', () => {
    const box = container();
    const cells = makeCells(4, (week) => week === 3);
    const { pitch } = layOutCalendar(box, cells);
    const { lefts } = measureColumns(box, cells);

    expect(lefts[3] - lefts[2]).toBeCloseTo(pitch);
  });

  it('measures in scrolled content coordinates', () => {
    const box = container();
    const cells = makeCells(10);

    layOutCalendar(box, cells);
    const unscrolled = measureColumns(box, cells).lefts[0];

    box.scrollLeft = 50;
    expect(measureColumns(box, cells).lefts[0]).toBeCloseTo(unscrolled + 50);
  });
});

describe('columnBox', () => {
  // Cells 10.4 wide, 3.15 apart.
  const layout = { lefts: [0, 13.55, 27.1], step: 13.55, cellWidth: 10.4 };

  it("frames a week's column with half the gap on either side", () => {
    const box = columnBox(layout, 1);

    expect(box.left).toBeCloseTo(13.55 - 3.15 / 2);
    expect(box.width).toBeCloseTo(13.55);
  });

  it('frames neighbouring weeks edge to edge, without overlapping', () => {
    const first = columnBox(layout, 0);
    const second = columnBox(layout, 1);

    expect(first.left + first.width).toBeCloseTo(second.left);
  });

  it('keeps stepping past the last week', () => {
    expect(columnBox(layout, 3).left).toBeCloseTo(27.1 + 13.55 - 3.15 / 2);
  });

  it('stays on the first week before the song starts', () => {
    expect(columnBox(layout, -1)).toEqual(columnBox(layout, 0));
  });
});

describe('measureColumns, mid-glow', () => {
  it('ignores the scaling of glowing cells', () => {
    const box = document.createElement('div');
    const cells = Array.from({ length: 3 }, () => Array.from({ length: 7 }, () => document.createElement('td')));
    const { originX, originY, firstLeft, pitch, cellSize, top } = layOutCalendar(box, cells);
    const unscaled = measureColumns(box, cells);

    // Every Sunday glows at 1.25×, about its centre.
    cells.forEach((week) => {
      const rect = week[0].getBoundingClientRect();
      const grow = (cellSize * 0.25) / 2;
      week[0].getBoundingClientRect = () => ({
        ...rect,
        left: rect.left - grow,
        top: rect.top - grow,
        right: rect.right + grow,
        bottom: rect.bottom + grow,
        width: rect.width + 2 * grow,
        height: rect.height + 2 * grow,
      });
    });

    const measured = measureColumns(box, cells);

    expect(measured.lefts[0]).toBeCloseTo(firstLeft - originX);
    expect(measured.lefts.map((left, i) => left - unscaled.lefts[i]).every((d) => Math.abs(d) < 1e-9)).toBe(true);
    expect(measured.cellWidth).toBeCloseTo(cellSize);
    expect(measured.step).toBeCloseTo(pitch);
    expect(measured.top).toBeCloseTo(top - originY);
  });
});
