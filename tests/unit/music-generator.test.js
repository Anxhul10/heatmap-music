import { describe, expect, it } from 'vitest';
import {
  DAYS_PER_WEEK,
  MAX_DAYS_PER_SECOND,
  MIN_DAYS_PER_SECOND,
  generateSong,
  validateCalendar,
} from '../../src/music/music-generator.js';
import { SCALES, midiToFrequency } from '../../src/music/music-theory.js';
import { readCalendar } from '../../src/content/github-calendar.js';
import { loadFixture } from '../helpers/calendar-html.js';
import { makeCalendar, uniformYear, weeksOf } from '../helpers/calendar-data.js';

const melody = (song) => song.notes.filter(({ voice }) => voice !== 'bass');
const bass = (song) => song.notes.filter(({ voice }) => voice === 'bass');
const pitchClassesOf = (song) => new Set(song.notes.map(({ midi }) => midi % 12));

const realCalendar = (fixture) => {
  document.body.innerHTML = loadFixture(fixture);

  return readCalendar(document.querySelector('table.ContributionCalendar-grid')).calendar;
};

describe('generateSong', () => {
  describe('with a real calendar', () => {
    const calendar = realCalendar('last-year.html');
    const song = generateSong(calendar);

    it('plays one note per active day, in its own slot', () => {
      const activeDays = calendar.weeks.flat().filter(({ level }) => level > 0);

      expect(melody(song)).toHaveLength(activeDays.length);
      melody(song).forEach(({ slot, week, weekday }) => {
        expect(slot).toBe(week * DAYS_PER_WEEK + weekday);
        expect(calendar.weeks[week][weekday].level).toBeGreaterThan(0);
      });
    });

    it('lasts one slot per calendar cell', () => {
      expect(song.slotCount).toBe(53 * 7);
      expect(song.durationSeconds).toBeCloseTo(song.slotCount / song.daysPerSecond);
      expect(song.durationSeconds).toBeGreaterThan(25);
      expect(song.durationSeconds).toBeLessThan(60);
    });

    it('keeps every note in its key and scale', () => {
      const scale = SCALES.find(({ name }) => name === song.scale);
      const rootClass = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'].indexOf(song.key);
      const allowed = new Set(scale.intervals.map((interval) => (rootClass + interval) % 12));

      expect([...pitchClassesOf(song)].every((pitchClass) => allowed.has(pitchClass))).toBe(true);
    });

    it('sorts notes by time', () => {
      song.notes.slice(1).forEach((note, index) => expect(note.slot).toBeGreaterThanOrEqual(song.notes[index].slot));
    });

    it('gives each note the frequency of its pitch', () => {
      song.notes.forEach(({ midi, frequency }) => expect(frequency).toBeCloseTo(midiToFrequency(midi)));
    });

    it('is the same song every time', () => {
      expect(generateSong(realCalendar('last-year.html'))).toEqual(song);
    });

    it('is a different song for a different calendar', () => {
      const other = generateSong(realCalendar('year-2024.html'));

      expect(other.notes).not.toEqual(song.notes);
    });
  });

  it('keeps padding as silent slots, so notes stay under their cells', () => {
    // Starts on a Wednesday and ends on a Monday.
    const song = generateSong(makeCalendar([[null, null, null, 1, 1, 1, 1], [1, 1, null, null, null, null, null]]));

    expect(song.slotCount).toBe(14);
    expect(melody(song).map(({ slot }) => slot)).toEqual([3, 4, 5, 6, 7, 8]);
  });

  it('puts Sunday, the top row, highest, and each later day lower', () => {
    const song = generateSong(makeCalendar(weeksOf(1, [2, 2, 2, 2, 2, 2, 2])));
    const pitches = melody(song).map(({ midi }) => midi);

    expect(pitches).toEqual([...pitches].sort((a, b) => b - a));
    expect(new Set(pitches).size).toBe(7);
  });

  it('plays busier days louder, longer and with a bell', () => {
    const song = generateSong(makeCalendar([[1, 2, 3, 4, 0, 0, 0]]));
    const [one, two, three, four] = melody(song);

    expect(one.velocity).toBeLessThan(two.velocity);
    expect(two.velocity).toBeLessThan(three.velocity);
    expect(three.velocity).toBeLessThan(four.velocity);
    expect(one.durationSlots).toBeLessThan(four.durationSlots);
    expect([one, two, three, four].map(({ voice }) => voice)).toEqual(['pluck', 'pluck', 'bell', 'bell']);
  });

  it('separates days of the same level by their exact counts', () => {
    const levels = [[2, 2, 0, 0, 0, 0, 0]];
    const song = generateSong(makeCalendar(levels, [[3, 9, 0, 0, 0, 0, 0]]));
    const [fewer, more] = melody(song);

    expect(fewer.velocity).toBeLessThan(more.velocity);
    // Without counts, the two days are alike.
    const [a, b] = melody(generateSong(makeCalendar(levels)));
    expect(a.velocity).toBe(b.velocity);
  });

  it('raises busier weeks', () => {
    const song = generateSong(makeCalendar([[1, 0, 0, 0, 0, 0, 0], [4, 4, 4, 4, 4, 4, 4]]));
    const quietSunday = melody(song).find(({ week }) => week === 0);
    const busySunday = melody(song).find(({ week, weekday }) => week === 1 && weekday === 0);

    expect(busySunday.midi).toBeGreaterThan(quietSunday.midi);
  });

  it('adds a bass note to each four-week bar with activity, and none to silent bars', () => {
    const quietBar = weeksOf(4, [0, 0, 0, 0, 0, 0, 0]);
    const activeBar = weeksOf(4, [0, 0, 0, 3, 0, 0, 0]);
    const song = generateSong(makeCalendar([...activeBar, ...quietBar, ...activeBar]));

    expect(bass(song).map(({ slot }) => slot)).toEqual([0, 56]);
    expect(bass(song).every(({ week }) => week === null)).toBe(true);
    expect(Math.max(...bass(song).map(({ midi }) => midi))).toBeLessThan(Math.min(...melody(song).map(({ midi }) => midi)));
  });

  it('plays a sparse calendar faster, in a darker scale, than a full one', () => {
    const sparse = generateSong(makeCalendar(weeksOf(53, [0, 0, 1, 0, 0, 0, 0])));
    const full = generateSong(uniformYear(3));

    // One day in seven is active; tempos are rounded to a tenth.
    expect(sparse.daysPerSecond).toBe(Math.round((MAX_DAYS_PER_SECOND - (MAX_DAYS_PER_SECOND - MIN_DAYS_PER_SECOND) / 7) * 10) / 10);
    expect(full.daysPerSecond).toBe(MIN_DAYS_PER_SECOND);
    expect(sparse.scale).toBe('minor pentatonic');
    expect(full.scale).toBe('major pentatonic');
  });

  it('makes a silent, empty song from a calendar without contributions', () => {
    const song = generateSong(uniformYear(0));

    expect(song.isEmpty).toBe(true);
    expect(song.notes).toEqual([]);
    expect(song.slotCount).toBe(371);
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
    [
      'a missing count when counts are claimed',
      (calendar) => ({ ...calendar, hasCounts: true }),
    ],
  ])('rejects %s', (_, build) => {
    expect(() => generateSong(build(valid()))).toThrow(TypeError);
  });
});
