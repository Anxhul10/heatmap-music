import { SCALES, degreeToMidi, midiToFrequency, noteName } from './music-theory.js';

// Turns a contribution calendar into a song. Pure, DOM-free and deterministic: the same calendar
// always gives the same song.
//
// The song walks the calendar the way it is drawn, a week (column) at a time, with each day of the
// week (row) getting its own time slot. So it lasts exactly one slot per calendar cell, and the
// playhead can sweep the columns in step with it.
//
// - Weekday → pitch: rows are adjacent steps of a pentatonic scale, with Sunday (the top row)
//   highest, so a full week is a falling run and the shape of each week can be heard.
// - Busy weeks → register: a week is raised by up to two scale steps, by how busy it is compared
//   with the busiest week, so active stretches lift the melody.
// - Activity → loudness, length and timbre: busier days play louder and ring longer, and the two
//   highest levels use a bell voice instead of a pluck. Exact counts refine this when available.
// - Inactive days and padding → rests, which keep their slot so timing matches the calendar.
// - Phrasing: every four weeks is a bar, and a bar with any activity gets a soft bass note following
//   a fixed progression, which gives sparse calendars a harmonic floor.
// - Key, scale and tempo come from the calendar as a whole (see deriveSettings).

export const DAYS_PER_WEEK = 7;
export const MAX_LEVEL = 4;
export const WEEKS_PER_BAR = 4;
export const SLOTS_PER_BAR = WEEKS_PER_BAR * DAYS_PER_WEEK;

// Calm for full calendars, brisker for sparse ones, where rests dominate.
export const MIN_DAYS_PER_SECOND = 8;
export const MAX_DAYS_PER_SECOND = 12;

// Below this share of active days the scale is minor; above the upper one, major.
const SPARSE_DENSITY = 0.2;
const BUSY_DENSITY = 0.55;

const MAX_WEEK_LIFT = 2;
const LOWEST_ROOT_MIDI = 50; // D3
const BASS_DEGREES_BELOW = 10; // two octaves of a five-note scale
// Scale degrees of the bass, one per bar: tonic, fifth, sixth, third (in major).
const BASS_PROGRESSION = [0, 3, 4, 2];

const isWholeNumber = (value) => Number.isInteger(value) && value >= 0;

/** Throws a TypeError unless `calendar` has the shape the calendar adapter produces. */
export const validateCalendar = (calendar) => {
  const weeks = calendar?.weeks;

  if (!Array.isArray(weeks) || weeks.length === 0) {
    throw new TypeError('A calendar needs at least one week.');
  }

  weeks.forEach((week, weekIndex) => {
    if (!Array.isArray(week) || week.length !== DAYS_PER_WEEK) {
      throw new TypeError(`Week ${weekIndex} must have ${DAYS_PER_WEEK} days.`);
    }

    week.forEach((day, weekday) => {
      const where = `Week ${weekIndex}, day ${weekday}`;

      if (!isWholeNumber(day?.level) || day.level > MAX_LEVEL) {
        throw new TypeError(`${where} has an invalid level ${day?.level}.`);
      }

      if (day.date !== null && typeof day.date !== 'string') {
        throw new TypeError(`${where} has an invalid date.`);
      }

      if (day.date === null && day.level !== 0) {
        throw new TypeError(`${where} is padding with a level.`);
      }

      if (calendar.hasCounts && !isWholeNumber(day.count)) {
        throw new TypeError(`${where} has no count, though the calendar has counts.`);
      }
    });
  });
};

// How busy a day was, from 0 (a rest) to 1 (the busiest kind of day). Levels are GitHub's own
// quartiles; exact counts, when present, separate days that share a level.
const intensityOf = (day, maxCount, hasCounts) => {
  if (day.level === 0) {
    return 0;
  }

  const byLevel = day.level / MAX_LEVEL;

  if (!hasCounts || maxCount === 0) {
    return byLevel;
  }

  return (byLevel + Math.log1p(day.count) / Math.log1p(maxCount)) / 2;
};

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

/** Key, scale and tempo, from the calendar as a whole. */
export const deriveSettings = (weeks) => {
  const days = weeks.flat().filter(({ date }) => date !== null);
  const active = days.filter(({ level }) => level > 0);
  const density = days.length ? active.length / days.length : 0;

  // A fingerprint of where in the year the activity fell, so different calendars land in
  // different keys. Stepping by fifths keeps neighbouring fingerprints in related keys.
  const fingerprint = weeks.reduce(
    (sum, week, weekIndex) => sum + week.reduce((weekSum, { level }) => weekSum + level * (weekIndex + 1), 0),
    0,
  );
  const keyOffset = (fingerprint * 7) % 12;

  let scaleIndex = 1;

  if (density < SPARSE_DENSITY) {
    scaleIndex = 0;
  } else if (density >= BUSY_DENSITY) {
    scaleIndex = 2;
  }

  const daysPerSecond = MAX_DAYS_PER_SECOND - (MAX_DAYS_PER_SECOND - MIN_DAYS_PER_SECOND) * clamp(density, 0, 1);

  return {
    rootMidi: LOWEST_ROOT_MIDI + keyOffset,
    scale: SCALES[scaleIndex],
    daysPerSecond: Math.round(daysPerSecond * 10) / 10,
    density,
    activeDays: active.length,
  };
};

const makeNote = ({ slot, week, weekday, midi, velocity, durationSlots, voice }) => ({
  slot,
  week,
  weekday,
  midi,
  frequency: midiToFrequency(midi),
  velocity,
  durationSlots,
  voice,
});

/**
 * @returns {{
 *   isEmpty: boolean, key: string, scale: string, daysPerSecond: number,
 *   weekCount: number, slotCount: number, durationSeconds: number,
 *   notes: Array<{ slot, week, weekday, midi, frequency, velocity, durationSlots, voice }>
 * }} Notes are sorted by slot. `week` and `weekday` are null for bass notes.
 */
export const generateSong = (calendar) => {
  validateCalendar(calendar);

  const { weeks, hasCounts = false } = calendar;
  const { rootMidi, scale, daysPerSecond, activeDays } = deriveSettings(weeks);
  const maxCount = hasCounts ? Math.max(0, ...weeks.flat().map(({ count }) => count)) : 0;
  const intensities = weeks.map((week) => week.map((day) => intensityOf(day, maxCount, hasCounts)));
  const weekTotals = intensities.map((week) => week.reduce((sum, value) => sum + value, 0));
  const busiestWeek = Math.max(...weekTotals);
  const notes = [];

  weeks.forEach((week, weekIndex) => {
    const lift = busiestWeek > 0 ? Math.round((weekTotals[weekIndex] / busiestWeek) * MAX_WEEK_LIFT) : 0;

    if (weekIndex % WEEKS_PER_BAR === 0) {
      const barWeeks = intensities.slice(weekIndex, weekIndex + WEEKS_PER_BAR);
      const barActive = barWeeks.flat().filter((value) => value > 0);

      if (barActive.length) {
        const bar = weekIndex / WEEKS_PER_BAR;
        const slot = weekIndex * DAYS_PER_WEEK;
        const barMean = barActive.reduce((sum, value) => sum + value, 0) / barActive.length;

        notes.push(
          makeNote({
            slot,
            week: null,
            weekday: null,
            midi: degreeToMidi({
              rootMidi,
              intervals: scale.intervals,
              degree: BASS_PROGRESSION[bar % BASS_PROGRESSION.length] - BASS_DEGREES_BELOW,
            }),
            velocity: 0.3 + 0.25 * barMean,
            durationSlots: barWeeks.length * DAYS_PER_WEEK,
            voice: 'bass',
          }),
        );
      }
    }

    week.forEach((day, weekday) => {
      const intensity = intensities[weekIndex][weekday];

      if (intensity === 0) {
        return;
      }

      notes.push(
        makeNote({
          slot: weekIndex * DAYS_PER_WEEK + weekday,
          week: weekIndex,
          weekday,
          midi: degreeToMidi({
            rootMidi,
            intervals: scale.intervals,
            degree: DAYS_PER_WEEK - 1 - weekday + lift,
          }),
          velocity: 0.3 + 0.7 * intensity,
          durationSlots: 1 + 3 * intensity,
          voice: day.level >= 3 ? 'bell' : 'pluck',
        }),
      );
    });
  });

  notes.sort((a, b) => a.slot - b.slot || a.midi - b.midi);

  const slotCount = weeks.length * DAYS_PER_WEEK;

  return {
    isEmpty: activeDays === 0,
    key: noteName(rootMidi),
    scale: scale.name,
    daysPerSecond,
    weekCount: weeks.length,
    slotCount,
    durationSeconds: slotCount / daysPerSecond,
    notes,
  };
};
