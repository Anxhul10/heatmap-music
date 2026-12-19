import { describe, expect, it } from 'vitest';
import { measureColumns, xAtSlot, xAtWeek } from '../../src/visualizer/geometry.js';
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

describe('xAtSlot', () => {
  const layout = { lefts: [0, 13.55, 27.1], step: 13.55 };

  it('crosses each column while its week plays', () => {
    expect(xAtSlot(layout, 0)).toBe(0);
    expect(xAtSlot(layout, 3.5)).toBeCloseTo(13.55 / 2);
    expect(xAtSlot(layout, 7)).toBeCloseTo(13.55);
  });

  it('reaches the end of the last column as the song ends', () => {
    expect(xAtSlot(layout, 21)).toBeCloseTo(27.1 + 13.55);
  });

  it('stays at the start before the song does', () => {
    expect(xAtSlot(layout, -3)).toBe(0);
  });
});

describe('xAtWeek', () => {
  it('stays on the week column, without sweeping', () => {
    const layout = { lefts: [0, 13.55, 27.1], step: 13.55 };

    expect(xAtWeek(layout, 3.5)).toBe(0);
    expect(xAtWeek(layout, 13.9)).toBe(13.55);
    expect(xAtWeek(layout, 99)).toBe(27.1);
  });
});
