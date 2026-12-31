// A small Web Audio synthesizer. It knows nothing about calendars or the page: it plays notes at
// given times on the audio clock, into sessions that can be cut off or left to ring out.
//
// One engine owns at most one AudioContext, created on first use, so the page never collects
// contexts. Each playback gets its own session bus into the shared master gain (the volume), which
// feeds a gentle compressor and then a fixed makeup gain. Stopping one playback silences and
// releases only its own nodes.

const SILENCE = 0.0001;
const DEFAULT_VOLUME = 0.7;
// Makeup gain after the compressor: a fixed lift of the whole mix, the same for every note, so the
// balance within each chord is unchanged.
//
// Headroom: with no makeup gain, a render of a busy calendar at the default volume (0.7) peaked
// near −10 dBFS after the compressor, so +4 dB puts it near −6 dBFS. Turning the volume up to 1
// adds 3.1 dB before the compressor, and the compressor (ratio 4 above −12 dB) takes back much of
// that on the loud chords. That should leave full volume a few dB below clipping, with a margin for
// the short transients the compressor's attack lets through. (These are estimates from that
// render.)
export const OUTPUT_GAIN_DB = 4;
const VOLUME_SMOOTHING_SECONDS = 0.03;
const STOP_FADE_SECONDS = 0.06;
const UNLOCK_TIMEOUT_MS = 1500;

// Each voice's timbre: all three are marimba-like, a sine bar struck by a mallet. A marimba's bars
// are tuned so the first overtone sits two octaves up (×4) and the next near ×10; both are struck
// bright and die away quickly, leaving the round fundamental. Times are in seconds; `ring` is how
// long a note sounds past its length.
export const VOICES = {
  // Levels 1–2: a soft mallet, with only a faint ×4 overtone.
  pluck: { wave: 'sine', gain: 0.34, attack: 0.002, ring: 0.35, brightness: [3200, 900], overtones: [{ ratio: 4, gain: 0.2, decay: 0.07 }] },
  // Levels 3–4: a harder mallet, brighter on the strike and ringing a little longer.
  bell: {
    wave: 'sine', gain: 0.3, attack: 0.002, ring: 0.6, brightness: [6500, 1600],
    overtones: [{ ratio: 4, gain: 0.38, decay: 0.12 }, { ratio: 10, gain: 0.1, decay: 0.04 }],
  },
  // Bars: a low marimba bar, struck softly and left to decay.
  bass: { wave: 'sine', gain: 0.26, attack: 0.004, ring: 0.5, brightness: [1400, 450], overtones: [{ ratio: 4, gain: 0.15, decay: 0.15 }] },
};

export class AudioBlockedError extends Error {
  constructor() {
    super('The browser did not allow audio to start.');
    this.name = 'AudioBlockedError';
  }
}

export const getAudioContextClass = (scope = globalThis) => scope.AudioContext ?? scope.webkitAudioContext ?? null;

// Higher notes sound louder at the same amplitude, so they are turned down a little.
const loudnessFor = (frequency) => Math.min(1, (440 / frequency) ** 0.3);

const clampVolume = (volume) => Math.min(Math.max(Number(volume) || 0, 0), 1);

/**
 * @param {{ AudioContextClass?: typeof AudioContext, volume?: number,
 *   setTimeout?: Function, clearTimeout?: Function }} options
 */
export const createAudioEngine = ({
  AudioContextClass = getAudioContextClass(),
  volume: initialVolume = DEFAULT_VOLUME,
  setTimeout: setTimer = globalThis.setTimeout.bind(globalThis),
  clearTimeout: clearTimer = globalThis.clearTimeout.bind(globalThis),
} = {}) => {
  let context = null;
  let master = null;
  let volume = clampVolume(initialVolume);
  const sessions = new Set();

  const ensureContext = () => {
    if (!AudioContextClass) {
      throw new Error('This browser does not support the Web Audio API.');
    }

    if (!context) {
      context = new AudioContextClass();
      master = context.createGain();
      master.gain.value = volume;

      // Chords of loud notes would clip; a gentle compressor keeps the sum in range.
      const limiter = context.createDynamicsCompressor();

      limiter.threshold.value = -12;
      limiter.ratio.value = 4;

      // After the compressor rather than before it, so the lift is uniform instead of being
      // partly squeezed back out of the louder chords.
      const output = context.createGain();

      output.gain.value = 10 ** (OUTPUT_GAIN_DB / 20);
      master.connect(limiter);
      limiter.connect(output);
      output.connect(context.destination);
    }

    return context;
  };

  const playVoiceNote = (session, { frequency, velocity, voice: voiceName, startTime, durationSeconds }) => {
    const voice = VOICES[voiceName];

    if (!voice) {
      throw new TypeError(`Unknown voice "${voiceName}".`);
    }

    const peak = Math.max(voice.gain * velocity * loudnessFor(frequency), SILENCE * 2);
    const peakTime = startTime + voice.attack;
    const endTime = startTime + durationSeconds + voice.ring;
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    const [brightFrom, brightTo] = voice.brightness;

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(brightFrom, startTime);
    filter.frequency.exponentialRampToValueAtTime(brightTo, endTime);

    envelope.gain.setValueAtTime(SILENCE, startTime);
    envelope.gain.linearRampToValueAtTime(peak, peakTime);

    if (voice.sustain) {
      envelope.gain.setValueAtTime(peak, Math.max(peakTime, startTime + durationSeconds));
    }

    envelope.gain.exponentialRampToValueAtTime(SILENCE, endTime);
    filter.connect(envelope);
    envelope.connect(session.bus);

    const nodes = [filter, envelope];
    const parts = [{ ratio: 1, gain: 1, wave: voice.wave }];

    (voice.overtones ?? []).forEach((overtone) => parts.push({ wave: 'sine', ...overtone }));

    parts.forEach((part) => {
      const oscillator = context.createOscillator();
      const level = context.createGain();

      oscillator.type = part.wave;
      oscillator.frequency.value = frequency * part.ratio;
      level.gain.setValueAtTime(part.gain, startTime);

      if (part.decay) {
        level.gain.exponentialRampToValueAtTime(SILENCE, startTime + voice.attack + part.decay);
      }

      oscillator.connect(level);
      level.connect(filter);
      nodes.push(oscillator, level);

      // Released as soon as it has played, so long songs don't accumulate nodes.
      const release = () => {
        session.oscillators.delete(oscillator);
        oscillator.removeEventListener('ended', release);
        oscillator.disconnect();
        level.disconnect();

        if (![...session.oscillators].some((other) => nodes.includes(other))) {
          filter.disconnect();
          envelope.disconnect();
        }
      };

      oscillator.addEventListener('ended', release);
      session.oscillators.add(oscillator);
      oscillator.start(startTime);
      oscillator.stop(endTime);
    });
  };

  const createSession = () => {
    ensureContext();

    const session = { bus: context.createGain(), oscillators: new Set(), timer: null, isOpen: true };

    session.bus.connect(master);
    sessions.add(session);

    const close = (afterSeconds) => {
      if (!session.isOpen) {
        return;
      }

      session.isOpen = false;
      session.timer = setTimer(() => {
        session.bus.disconnect();
        session.oscillators.clear();
        sessions.delete(session);
      }, afterSeconds * 1000);
    };

    return {
      /** Schedules a note. Times are on the audio clock (`engine.currentTime`). */
      playNote: (note) => {
        if (!session.isOpen) {
          throw new Error('This session has ended.');
        }

        playVoiceNote(session, note);
      },
      /** Cuts the session off: fades it out quickly and cancels every note not yet played. */
      stop: () => {
        if (!session.isOpen) {
          return;
        }

        const now = context.currentTime;

        session.bus.gain.cancelScheduledValues(now);
        session.bus.gain.setValueAtTime(session.bus.gain.value, now);
        session.bus.gain.linearRampToValueAtTime(SILENCE, now + STOP_FADE_SECONDS);
        session.oscillators.forEach((oscillator) => {
          try {
            oscillator.stop(now + STOP_FADE_SECONDS);
          } catch {
            // Already stopped: nothing left to cancel.
          }
        });
        close(STOP_FADE_SECONDS * 2);
      },
      /** Lets the notes already playing ring out, then releases the session. */
      release: (ringSeconds = Math.max(...Object.values(VOICES).map(({ ring }) => ring)) + 0.1) => close(ringSeconds),
      get isOpen() {
        return session.isOpen;
      },
    };
  };

  return {
    get currentTime() {
      return context?.currentTime ?? 0;
    },
    get volume() {
      return volume;
    },
    get isSupported() {
      return Boolean(AudioContextClass);
    },
    /**
     * Creates or resumes the audio context. Call it from a click or key handler: browsers only let
     * audio start in response to the user. Rejects with AudioBlockedError if audio stays locked.
     */
    unlock: async () => {
      const audio = ensureContext();

      if (audio.state === 'running') {
        return;
      }

      let timer;
      const timeout = new Promise((resolve) => {
        timer = setTimer(resolve, UNLOCK_TIMEOUT_MS);
      });

      try {
        await Promise.race([audio.resume(), timeout]);
      } finally {
        clearTimer(timer);
      }

      if (audio.state !== 'running') {
        throw new AudioBlockedError();
      }
    },
    /** Freezes the audio clock, and with it every scheduled note. */
    suspend: async () => {
      if (context?.state === 'running') {
        await context.suspend();
      }
    },
    resume: async () => {
      if (context && context.state !== 'running' && context.state !== 'closed') {
        await context.resume();
      }
    },
    createSession,
    setVolume: (next) => {
      volume = clampVolume(next);

      if (master) {
        master.gain.setTargetAtTime(volume, context.currentTime, VOLUME_SMOOTHING_SECONDS);
      }
    },
    /** Stops everything and closes the audio context. The engine can start afresh afterwards. */
    destroy: async () => {
      sessions.forEach((session) => {
        clearTimer(session.timer);
        session.bus.disconnect();
      });
      sessions.clear();

      const closing = context;

      context = null;
      master = null;

      if (closing && closing.state !== 'closed') {
        await closing.close();
      }
    },
  };
};
