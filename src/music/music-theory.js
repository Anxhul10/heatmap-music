// Pitch arithmetic. Pure and DOM-free.

export const SEMITONES_PER_OCTAVE = 12;
export const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

// Five-note scales without semitones, so any notes sounding together stay consonant. Listed
// darkest to brightest, which is how the generator picks one from the calendar's mood.
export const SCALES = [
  { name: 'minor pentatonic', intervals: [0, 3, 5, 7, 10] },
  { name: 'suspended pentatonic', intervals: [0, 2, 5, 7, 10] },
  { name: 'major pentatonic', intervals: [0, 2, 4, 7, 9] },
];

export const midiToFrequency = (midi) => 440 * 2 ** ((midi - 69) / SEMITONES_PER_OCTAVE);

/**
 * The MIDI note `degree` scale steps above `rootMidi`, wrapping into higher octaves, or lower ones
 * for negative degrees.
 */
export const degreeToMidi = ({ rootMidi, intervals, degree }) => {
  if (!Number.isInteger(degree)) {
    throw new TypeError(`Scale degree must be an integer, got ${degree}.`);
  }

  const octave = Math.floor(degree / intervals.length);
  const step = degree - octave * intervals.length;

  return rootMidi + octave * SEMITONES_PER_OCTAVE + intervals[step];
};

export const noteName = (midi) => NOTE_NAMES[((midi % SEMITONES_PER_OCTAVE) + SEMITONES_PER_OCTAVE) % SEMITONES_PER_OCTAVE];
