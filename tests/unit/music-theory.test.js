import { describe, expect, it } from 'vitest';
import { SCALES, degreeToMidi, midiToFrequency, noteName } from '../../src/music/music-theory.js';

const MAJOR = SCALES.find(({ name }) => name === 'major pentatonic').intervals;

describe('music theory', () => {
  it('tunes A4 to 440 Hz and doubles per octave', () => {
    expect(midiToFrequency(69)).toBe(440);
    expect(midiToFrequency(81)).toBeCloseTo(880);
    expect(midiToFrequency(60)).toBeCloseTo(261.626, 3);
  });

  it('walks up a scale into the next octave', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map((degree) => degreeToMidi({ rootMidi: 60, intervals: MAJOR, degree }))).toEqual([
      60, 62, 64, 67, 69, 72, 74,
    ]);
  });

  it('walks down a scale into lower octaves', () => {
    expect(degreeToMidi({ rootMidi: 60, intervals: MAJOR, degree: -1 })).toBe(57);
    expect(degreeToMidi({ rootMidi: 60, intervals: MAJOR, degree: -10 })).toBe(36);
  });

  it('rejects a fractional degree', () => {
    expect(() => degreeToMidi({ rootMidi: 60, intervals: MAJOR, degree: 1.5 })).toThrow(TypeError);
  });

  it('uses only scales without semitone steps', () => {
    SCALES.forEach(({ intervals }) => {
      const steps = [...intervals.slice(1), 12].map((value, index) => value - intervals[index]);

      expect(Math.min(...steps)).toBeGreaterThanOrEqual(2);
    });
  });

  it('names notes', () => {
    expect([60, 61, 69, 70, 47].map(noteName)).toEqual(['C', 'C♯', 'A', 'B♭', 'B']);
  });
});
