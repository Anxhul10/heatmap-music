import { beforeEach, describe, expect, it } from 'vitest';
import { FADE_MS, HOLD_MS, createCellEffects } from '../../src/visualizer/cell-effects.js';
import { installFakeAnimations } from '../helpers/fake-dom.js';

const WEEK_MS = 600;

// A week's column: Sunday to Saturday.
const makeWeek = () => Array.from({ length: 7 }, () => document.createElement('td'));
const note = (weekday, strength = 0.5) => ({ weekday, strength });

describe('createCellEffects', () => {
  let fake;
  let week;

  const glowsOf = () => fake.animations.filter(({ options }) => options.fill === 'forwards' && options.duration > 0);
  const marksOf = () => fake.animations.filter(({ keyframes }) => String(keyframes[0].boxShadow).startsWith('inset'));

  beforeEach(() => {
    fake = installFakeAnimations();
    week = makeWeek();
  });

  describe('with motion', () => {
    let effects;

    beforeEach(() => {
      effects = createCellEffects({ reducedMotion: false });
    });

    describe('lighting a week', () => {
      beforeEach(() => {
        effects.lightWeek(week, [note(0, 0.2), note(3, 1), note(6, 0.6)], WEEK_MS);
      });

      it('animates all seven cells at once', () => {
        expect(fake.inEffect().map(({ element }) => element).sort()).toEqual([...week].sort());
        expect(new Set(fake.inEffect().map(({ element }) => element)).size).toBe(7);
      });

      it('glows the days with contributions, for the length of the week, busier days more', () => {
        const glows = glowsOf();

        expect(glows.map(({ element }) => week.indexOf(element))).toEqual([0, 3, 6]);
        glows.forEach(({ options }) => expect(options.duration).toBe(WEEK_MS));
        expect(glows[0].keyframes[0].transform).toBe('scale(1.05)');
        expect(glows[1].keyframes[0].transform).toBe('scale(1.25)');
      });

      it('outlines the days without contributions for the week, without a trail', () => {
        const marks = marksOf();

        expect(marks.map(({ element }) => week.indexOf(element))).toEqual([1, 2, 4, 5]);
        marks.forEach(({ options }) => {
          expect(options.duration).toBe(WEEK_MS);
          expect(options.fill).toBeUndefined();
        });
        marks.forEach((mark) => mark.finish());
        expect(fake.inEffect().map(({ element }) => week.indexOf(element))).toEqual([0, 3, 6]);
      });

      it('leaves a trail on the active days once the week is over', () => {
        glowsOf().forEach((glow) => glow.finish());

        const trails = fake.inEffect().filter(({ keyframes }) => keyframes.length === 1);
        expect(trails.map(({ element }) => week.indexOf(element))).toEqual([0, 3, 6]);
        expect(trails[0].keyframes).toEqual([{ filter: 'brightness(1.25) saturate(1.2)' }]);
      });

      it('pauses and resumes every effect, outlines included', () => {
        effects.pause();
        expect(fake.inEffect().every(({ playState }) => playState === 'paused')).toBe(true);
        effects.resume();
        expect(fake.inEffect().every(({ playState }) => playState === 'running')).toBe(true);
      });
    });

    it('skips padding in partial weeks', () => {
      const partial = [null, null, null, ...week.slice(3)];

      effects.lightWeek(partial, [note(4)], WEEK_MS);

      expect(fake.inEffect().map(({ element }) => week.indexOf(element)).sort()).toEqual([3, 4, 5, 6]);
    });

    it('outlines every day of a week without contributions', () => {
      effects.lightWeek(week, [], WEEK_MS);

      expect(marksOf()).toHaveLength(7);
      expect(glowsOf()).toHaveLength(0);
    });

    it('never glows for less than a quarter second', () => {
      effects.lightWeek(week, [note(0)], 50);

      expect(glowsOf()[0].options.duration).toBe(250);
    });

    describe('when cleared', () => {
      beforeEach(() => {
        effects.lightWeek(week, [note(0), note(1)], WEEK_MS);
        glowsOf()[0].finish();
        effects.clear();
      });

      it('puts every cell back at once', () => {
        expect(fake.inEffect()).toHaveLength(0);
        expect(effects.litCount).toBe(0);
      });

      it('ignores a glow that finishes afterwards', () => {
        glowsOf()[1].finish();

        expect(fake.inEffect()).toHaveLength(0);
      });

      it('lights nothing more', () => {
        effects.lightWeek(makeWeek(), [note(2)], WEEK_MS);

        expect(fake.inEffect()).toHaveLength(0);
      });
    });

    describe('at the end of the song', () => {
      let lastWeek;

      beforeEach(() => {
        effects.lightWeek(week, [note(0)], WEEK_MS);
        glowsOf()[0].finish();
        // The last week is still lit when the song ends.
        lastWeek = makeWeek();
        effects.lightWeek(lastWeek, [note(5)], WEEK_MS);
        effects.fadeOut();
      });

      it('holds, then fades every lit cell, including the last week, and drops the outlines', () => {
        const fades = fake.inEffect();

        expect(fades.map(({ element }) => element)).toEqual([week[0], lastWeek[5]]);
        fades.forEach(({ options }) => {
          expect(options).toMatchObject({ delay: HOLD_MS, duration: FADE_MS, fill: 'backwards' });
        });
      });

      it('restores the cells once the fades end', () => {
        fake.inEffect().forEach((fade) => fade.finish());

        expect(fake.inEffect()).toHaveLength(0);
        expect(effects.fadingCount).toBe(0);
      });

      it('cancels the fades if cleared, as when playing again', () => {
        effects.clear();

        expect(fake.inEffect()).toHaveLength(0);
      });
    });
  });

  it('with reduced motion, only brightens: no scaling or halo', () => {
    const effects = createCellEffects({ reducedMotion: true });

    effects.lightWeek(week, [note(0, 1)], WEEK_MS);

    glowsOf()[0].keyframes.forEach((keyframe) => {
      expect(keyframe).not.toHaveProperty('transform');
      expect(keyframe).not.toHaveProperty('boxShadow');
    });
    marksOf().forEach(({ keyframes }) => keyframes.forEach((keyframe) => expect(keyframe).not.toHaveProperty('transform')));
  });
});
