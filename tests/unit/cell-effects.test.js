import { beforeEach, describe, expect, it } from 'vitest';
import { FADE_MS, HOLD_MS, createCellEffects } from '../../src/visualizer/cell-effects.js';
import { installFakeAnimations } from '../helpers/fake-dom.js';

describe('createCellEffects', () => {
  let fake;
  let cells;

  beforeEach(() => {
    fake = installFakeAnimations();
    cells = Array.from({ length: 3 }, () => document.createElement('td'));
  });

  describe('with motion', () => {
    let effects;

    beforeEach(() => {
      effects = createCellEffects({ reducedMotion: false });
    });

    it('glows a cell for its note, stronger notes more', () => {
      effects.glow(cells[0], { strength: 0.2, durationMs: 400 });
      effects.glow(cells[1], { strength: 1, durationMs: 900 });
      const [weak, strong] = fake.animations;

      expect(weak.options.duration).toBe(400);
      expect(strong.options.duration).toBe(900);
      expect(weak.keyframes[0].transform).toBe('scale(1.07)');
      expect(strong.keyframes[0].transform).toBe('scale(1.35)');
    });

    it('never glows for less than a quarter second', () => {
      effects.glow(cells[0], { strength: 0.5, durationMs: 50 });

      expect(fake.animations[0].options.duration).toBe(250);
    });

    it('leaves a trail on the cell once its glow ends', () => {
      effects.glow(cells[0], { strength: 0.5, durationMs: 400 });
      fake.animations[0].finish();

      expect(fake.inEffectOn(cells[0])).toHaveLength(1);
      expect(fake.inEffectOn(cells[0])[0].keyframes).toEqual([{ filter: 'brightness(1.25) saturate(1.2)' }]);
    });

    it('pauses and resumes every effect', () => {
      effects.glow(cells[0], { strength: 0.5, durationMs: 400 });
      effects.pause();
      expect(fake.animations[0].playState).toBe('paused');
      effects.resume();
      expect(fake.animations[0].playState).toBe('running');
    });

    describe('when cleared', () => {
      beforeEach(() => {
        effects.glow(cells[0], { strength: 0.5, durationMs: 400 });
        fake.animations[0].finish();
        effects.glow(cells[1], { strength: 0.5, durationMs: 400 });
        effects.clear();
      });

      it('puts every cell back at once', () => {
        expect(fake.inEffect()).toHaveLength(0);
        expect(effects.litCount).toBe(0);
      });

      it('ignores a glow that finishes afterwards', () => {
        fake.animations[2].finish();

        expect(fake.inEffect()).toHaveLength(0);
      });

      it('lights nothing more', () => {
        effects.glow(cells[2], { strength: 1, durationMs: 400 });

        expect(fake.inEffect()).toHaveLength(0);
      });
    });

    describe('at the end of the song', () => {
      beforeEach(() => {
        effects.glow(cells[0], { strength: 0.5, durationMs: 400 });
        fake.animations[0].finish();
        // The last week is still glowing when the song ends.
        effects.glow(cells[1], { strength: 0.5, durationMs: 400 });
        effects.fadeOut();
      });

      it('holds, then fades every lit cell, including those still glowing', () => {
        const fades = fake.inEffect();

        expect(fades.map(({ element }) => element)).toEqual([cells[0], cells[1]]);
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

      it('leaves no trail from a glow that finishes during the fade', () => {
        fake.animations[1].finish();

        expect(fake.inEffect()).toHaveLength(2);
      });
    });
  });

  it('with reduced motion, only brightens: no scaling or halo', () => {
    const effects = createCellEffects({ reducedMotion: true });

    effects.glow(cells[0], { strength: 1, durationMs: 400 });

    fake.animations[0].keyframes.forEach((keyframe) => {
      expect(keyframe).not.toHaveProperty('transform');
      expect(keyframe).not.toHaveProperty('boxShadow');
    });
  });
});
