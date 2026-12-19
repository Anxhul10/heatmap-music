import { beforeEach, describe, expect, it } from 'vitest';
import { createCellEffects } from '../../src/visualizer/cell-effects.js';
import { installFakeAnimations } from '../helpers/fake-dom.js';

const WEEK_MS = 600;

const makeCells = (count) => Array.from({ length: count }, () => document.createElement('td'));

describe('createCellEffects', () => {
  let fake;
  let cells;

  const litCells = () => fake.inEffect().map(({ element }) => element);
  const peakOf = (cell) => fake.animations.find(({ element }) => element === cell).keyframes[0];

  beforeEach(() => {
    fake = installFakeAnimations();
    cells = makeCells(7);
  });

  describe('with motion', () => {
    let effects;

    beforeEach(() => {
      effects = createCellEffects({ reducedMotion: false });
    });

    it('lights exactly the days it is given', () => {
      effects.lightWeek([{ cell: cells[1], strength: 0.5 }, { cell: cells[3], strength: 0.5 }, { cell: cells[5], strength: 0.5 }], WEEK_MS);

      expect(litCells()).toEqual([cells[1], cells[3], cells[5]]);
      [0, 2, 4, 6].forEach((index) => expect(fake.animations.some(({ element }) => element === cells[index])).toBe(false));
    });

    it('lights nothing for a week without active days', () => {
      effects.lightWeek([], WEEK_MS);

      expect(fake.animations).toHaveLength(0);
    });

    it('glows busier days more strongly', () => {
      effects.lightWeek([{ cell: cells[0], strength: 0.25 }, { cell: cells[1], strength: 1 }], WEEK_MS);

      const scale = (cell) => Number(/scale\(([\d.]+)\)/.exec(peakOf(cell).transform)[1]);
      const brightness = (cell) => Number(/brightness\(([\d.]+)\)/.exec(peakOf(cell).filter)[1]);

      expect(scale(cells[0])).toBeCloseTo(1.06);
      expect(scale(cells[1])).toBeCloseTo(1.24);
      expect(brightness(cells[0])).toBeCloseTo(1.525);
      expect(brightness(cells[1])).toBeCloseTo(2.2);
    });

    it('keeps the glow inside the cell: no halo, shadow or outline', () => {
      effects.lightWeek([{ cell: cells[0], strength: 1 }], WEEK_MS);

      fake.animations[0].keyframes.forEach((keyframe) => {
        expect(Object.keys(keyframe).sort()).toEqual(['filter', 'offset', 'transform']);
      });
    });

    it('settles each glow back to the cell itself over the week, leaving nothing behind', () => {
      effects.lightWeek([{ cell: cells[0], strength: 1 }], WEEK_MS);
      const [glow] = fake.animations;

      expect(glow.options.duration).toBe(WEEK_MS);
      expect(glow.options.fill).toBeUndefined();
      // Held at full strength for the first half of the week, then back to the cell's own look.
      expect(glow.keyframes[1]).toEqual({ ...glow.keyframes[0], offset: 0.5 });
      expect(glow.keyframes.at(-1)).toEqual({ transform: 'scale(1)', filter: 'brightness(1) saturate(1)', offset: 1 });
      glow.finish();
      expect(fake.inEffect()).toHaveLength(0);
      expect(effects.litCount).toBe(0);
    });

    it('never glows for less than a quarter second', () => {
      effects.lightWeek([{ cell: cells[0], strength: 0.5 }], 50);

      expect(fake.animations[0].options.duration).toBe(250);
    });

    it("puts the previous week's cells back when the next week starts", () => {
      const nextWeek = makeCells(7);

      effects.lightWeek([{ cell: cells[0], strength: 1 }, { cell: cells[4], strength: 0.5 }], WEEK_MS);
      effects.lightWeek([{ cell: nextWeek[2], strength: 0.5 }], WEEK_MS);

      expect(litCells()).toEqual([nextWeek[2]]);
    });

    it('pauses and resumes the glows', () => {
      effects.lightWeek([{ cell: cells[0], strength: 0.5 }], WEEK_MS);
      effects.pause();
      expect(fake.animations[0].playState).toBe('paused');
      effects.resume();
      expect(fake.animations[0].playState).toBe('running');
    });

    describe('when cleared', () => {
      beforeEach(() => {
        effects.lightWeek([{ cell: cells[0], strength: 1 }, { cell: cells[1], strength: 0.5 }], WEEK_MS);
        effects.clear();
      });

      it('puts every cell back at once', () => {
        expect(fake.inEffect()).toHaveLength(0);
        expect(effects.litCount).toBe(0);
      });

      it('lights nothing more', () => {
        effects.lightWeek([{ cell: cells[2], strength: 1 }], WEEK_MS);

        expect(fake.inEffect()).toHaveLength(0);
      });
    });
  });

  it('with reduced motion, only brightens: no scaling', () => {
    const effects = createCellEffects({ reducedMotion: true });

    effects.lightWeek([{ cell: cells[0], strength: 1 }, { cell: cells[1], strength: 0.25 }], WEEK_MS);

    expect(litCells()).toEqual([cells[0], cells[1]]);
    fake.animations.forEach(({ keyframes }) => keyframes.forEach((keyframe) => expect(Object.keys(keyframe).sort()).toEqual(['filter', 'offset'])));
    expect(peakOf(cells[0]).filter).toBe('brightness(1.85)');
    expect(peakOf(cells[1]).filter).toBe('brightness(1.4)');
  });
});
