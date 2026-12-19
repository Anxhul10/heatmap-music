import { describe, expect, it } from 'vitest';
import {
  MAX_WEEKS_PER_SECOND,
  MIN_WEEKS_PER_SECOND,
  generateSong,
  validateCalendar,
} from '../../src/music/music-generator.js';
import { SCALES, midiToFrequency } from '../../src/music/music-theory.js';
import { readCalendar } from '../../src/content/github-calendar.js';
import { loadFixture } from '../helpers/calendar-html.js';
import { makeCalendar, uniformYear, weeksOf } from '../helpers/calendar-data.js';

const melody = (song) => song.notes.filter(({ voice }) => voice !== 'bass');
const bass = (song) => song.notes.filter(({ voice }) => voice === 'bass');
const ofWeek = (song, week) => melody(song).filter((note) => note.week === week);
const pitchClassesOf = (song) => new Set(song.notes.map(({ midi }) => midi % 12));

const realCalendar = (fixture) => {
  document.body.innerHTML = loadFixture(fixture);

  return readCalendar(document.querySelector('table.ContributionCalendar-grid')).calendar;
};

describe('generateSong', () => {
  describe('with a real calendar', () => {
    const calendar = realCalendar('last-year.html');
    const song = generateSong(calendar);

    it('has one step per week', () => {
      expect(song.stepCount).toBe(53);
      expect(song.weekCount).toBe(53);
      expect(song.durationSeconds).toBeCloseTo(53 / song.weeksPerSecond);
      expect(song.durationSeconds).toBeGreaterThan(25);
      expect(song.durationSeconds).toBeLessThan(50);
    });

    it("plays every active day's note in its own week's step, all seven together", () => {
      const activeDays = calendar.weeks.flat().filter(({ level }) => level > 0);

      expect(melody(song)).toHaveLength(activeDays.length);
      melody(song).forEach(({ step, week, weekday }) => {
        expect(step).toBe(week);
        expect(calendar.weeks[week][weekday].level).toBeGreaterThan(0);
      });
    });

    it('keeps every note in its key and scale', () => {
      const scale = SCALES.find(({ name }) => name === song.scale);
      const rootClass = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'].indexOf(song.key);
      const allowed = new Set(scale.intervals.map((interval) => (rootClass + interval) % 12));

      expect([...pitchClassesOf(song)].every((pitchClass) => allowed.has(pitchClass))).toBe(true);
    });

    it('sorts notes by step', () => {
      song.notes.slice(1).forEach((note, index) => expect(note.step).toBeGreaterThanOrEqual(song.notes[index].step));
    });

    it('gives each note the frequency of its pitch', () => {
      song.notes.forEach(({ midi, frequency }) => expect(frequency).toBeCloseTo(midiToFrequency(midi)));
    });

    it('is the same song every time', () => {
      expect(generateSong(realCalendar('last-year.html'))).toEqual(song);
    });

    it('is a different song for a different calendar', () => {
      expect(generateSong(realCalendar('year-2024.html')).notes).not.toEqual(song.notes);
    });
  });

  it('plays a full week as one chord of seven different pitches, Sunday highest', () => {
    const song = generateSong(makeCalendar(weeksOf(1, [2, 2, 2, 2, 2, 2, 2])));
    const chord = ofWeek(song, 0);
    const byWeekday = [...chord].sort((a, b) => a.weekday - b.weekday).map(({ midi }) => midi);

    expect(chord).toHaveLength(7);
    expect(new Set(chord.map(({ step }) => step))).toEqual(new Set([0]));
    expect(byWeekday).toEqual([...byWeekday].sort((a, b) => b - a));
    expect(new Set(byWeekday).size).toBe(7);
  });

  it('balances a full week against a sparse one, so chords stay even', () => {
    const song = generateSong(makeCalendar([[2, 0, 0, 0, 0, 0, 0], [2, 2, 2, 2, 2, 2, 2]]));
    const alone = ofWeek(song, 0)[0];
    const inChord = ofWeek(song, 1).find(({ weekday }) => weekday === 0);

    expect(inChord.velocity).toBeLessThan(alone.velocity);
    expect(inChord.strength).toBe(alone.strength);
  });

  it('plays busier days louder, longer and with a bell', () => {
    const song = generateSong(makeCalendar([[1, 2, 3, 4, 0, 0, 0]]));
    const [one, two, three, four] = [...ofWeek(song, 0)].sort((a, b) => a.weekday - b.weekday);

    expect(one.velocity).toBeLessThan(two.velocity);
    expect(two.velocity).toBeLessThan(three.velocity);
    expect(three.velocity).toBeLessThan(four.velocity);
    expect(one.strength).toBeLessThan(four.strength);
    expect(one.durationSteps).toBeLessThan(four.durationSteps);
    expect([one, two, three, four].map(({ voice }) => voice)).toEqual(['pluck', 'pluck', 'bell', 'bell']);
  });

  it('separates days of the same level by their exact counts', () => {
    const levels = [[2, 2, 0, 0, 0, 0, 0]];
    const [fewer, more] = [...ofWeek(generateSong(makeCalendar(levels, [[3, 9, 0, 0, 0, 0, 0]])), 0)].sort(
      (a, b) => a.weekday - b.weekday,
    );

    expect(fewer.velocity).toBeLessThan(more.velocity);
    // Without counts, the two days are alike.
    const [a, b] = ofWeek(generateSong(makeCalendar(levels)), 0);
    expect(a.velocity).toBe(b.velocity);
  });

  it('raises busier weeks', () => {
    const song = generateSong(makeCalendar([[1, 0, 0, 0, 0, 0, 0], [4, 4, 4, 4, 4, 4, 4]]));
    const quietSunday = ofWeek(song, 0)[0];
    const busySunday = ofWeek(song, 1).find(({ weekday }) => weekday === 0);

    expect(busySunday.midi).toBeGreaterThan(quietSunday.midi);
  });

  it('keeps a silent step for a week without contributions', () => {
    const song = generateSong(makeCalendar([[1, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0, 0, 0, 0], [0, 0, 3, 0, 0, 0, 0]]));

    expect(song.stepCount).toBe(3);
    expect(ofWeek(song, 1)).toEqual([]);
    expect(melody(song).map(({ step }) => step)).toEqual([0, 2]);
  });

  it('keeps partial first and last weeks as whole steps, with notes only for real days', () => {
    // Starts on a Wednesday and ends on a Monday.
    const song = generateSong(makeCalendar([[null, null, null, 1, 2, 1, 1], [1, 3, null, null, null, null, null]]));

    expect(song.stepCount).toBe(2);
    expect(ofWeek(song, 0).map(({ weekday }) => weekday).sort()).toEqual([3, 4, 5, 6]);
    expect(ofWeek(song, 1).map(({ weekday }) => weekday).sort()).toEqual([0, 1]);
  });

  it('adds a bass note to each four-week bar with activity, and none to silent bars', () => {
    const quietBar = weeksOf(4, [0, 0, 0, 0, 0, 0, 0]);
    const activeBar = weeksOf(4, [0, 0, 0, 3, 0, 0, 0]);
    const song = generateSong(makeCalendar([...activeBar, ...quietBar, ...activeBar]));

    expect(bass(song).map(({ step }) => step)).toEqual([0, 8]);
    expect(bass(song).every(({ week, durationSteps }) => week === null && durationSteps === 4)).toBe(true);
    expect(Math.max(...bass(song).map(({ midi }) => midi))).toBeLessThan(Math.min(...melody(song).map(({ midi }) => midi)));
  });

  it('plays a sparse calendar faster, in a darker scale, than a full one', () => {
    const sparse = generateSong(makeCalendar(weeksOf(53, [0, 0, 1, 0, 0, 0, 0])));
    const full = generateSong(uniformYear(3));

    expect(sparse.weeksPerSecond).toBeCloseTo(MAX_WEEKS_PER_SECOND - (MAX_WEEKS_PER_SECOND - MIN_WEEKS_PER_SECOND) / 7, 2);
    expect(full.weeksPerSecond).toBe(MIN_WEEKS_PER_SECOND);
    expect(sparse.scale).toBe('minor pentatonic');
    expect(full.scale).toBe('major pentatonic');
  });

  it('makes a silent, empty song from a calendar without contributions', () => {
    const song = generateSong(uniformYear(0));

    expect(song.isEmpty).toBe(true);
    expect(song.notes).toEqual([]);
    expect(song.stepCount).toBe(53);
  });

  it('plays a single contribution', () => {
    const song = generateSong(makeCalendar([[0, 0, 0, 0, 0, 0, 4]]));

    expect(song.isEmpty).toBe(false);
    expect(melody(song)).toHaveLength(1);
    expect(bass(song)).toHaveLength(1);
  });
});

describe('validateCalendar', () => {
  const valid = () => makeCalendar([[0, 1, 2, 3, 4, 0, 0]]);

  it('accepts what the calendar adapter returns', () => {
    expect(() => validateCalendar(valid())).not.toThrow();
  });

  it.each([
    ['nothing', () => undefined],
    ['no weeks', () => ({ weeks: [] })],
    ['a short week', () => ({ weeks: [[{ date: null, level: 0 }]] })],
    ['a level above 4', (calendar) => { calendar.weeks[0][1].level = 5; return calendar; }],
    ['a fractional level', (calendar) => { calendar.weeks[0][1].level = 1.5; return calendar; }],
    ['padding with a level', (calendar) => { calendar.weeks[0][1].date = null; return calendar; }],
    ['a missing day', (calendar) => { calendar.weeks[0][1] = null; return calendar; }],
    ['a missing count when counts are claimed', (calendar) => ({ ...calendar, hasCounts: true })],
  ])('rejects %s', (_, build) => {
    expect(() => generateSong(build(valid()))).toThrow(TypeError);
  });
});
