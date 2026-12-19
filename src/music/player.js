// Plays a generated song on an audio engine, and reports what is sounding as it sounds, so
// visuals can follow. It knows nothing about the page.
//
// Timing follows the audio clock, never timers: notes are scheduled a little ahead on the clock,
// and a frame loop reports each note once the clock reaches it. Pausing suspends the audio
// context, which freezes that clock, so the music and anything following it pause together.
//
// Every playback has a token. Stopping or starting again replaces it, and every asynchronous
// continuation checks it first, so nothing from an earlier playback can act after it ended.

export const PlayerState = Object.freeze({
  IDLE: 'idle',
  STARTING: 'starting',
  PLAYING: 'playing',
  PAUSED: 'paused',
});

const LEAD_IN_SECONDS = 0.1;
// Generous, so throttled timers in a background tab still keep ahead of the music.
const SCHEDULE_AHEAD_SECONDS = 1.2;
const SCHEDULE_INTERVAL_MS = 100;
// Notes reported later than this (the tab was hidden, so frames stopped) are skipped rather than
// all lighting up at once when it comes back.
const STALE_NOTE_SECONDS = 0.25;

const defaultTimers = () => ({
  setInterval: globalThis.setInterval.bind(globalThis),
  clearInterval: globalThis.clearInterval.bind(globalThis),
  requestAnimationFrame: globalThis.requestAnimationFrame.bind(globalThis),
  cancelAnimationFrame: globalThis.cancelAnimationFrame.bind(globalThis),
});

const noop = () => {};

/**
 * @param {{
 *   engine: ReturnType<import('./audio-engine.js').createAudioEngine>,
 *   onNote?: (note) => void,          // a calendar day's note is sounding now
 *   onProgress?: ({ position, elapsed, duration }) => void,   // every frame while playing
 *   onStateChange?: (state) => void,
 *   onEnd?: () => void,               // the song played to the end
 *   onError?: (error) => void,        // audio failed to start or resume
 *   timers?: object,
 * }} options
 */
export const createPlayer = ({
  engine,
  onNote = noop,
  onProgress = noop,
  onStateChange = noop,
  onEnd = noop,
  onError = noop,
  timers = defaultTimers(),
}) => {
  let state = PlayerState.IDLE;
  let token = 0;
  let run = null;
  let interval = null;
  let frame = null;

  const setState = (next) => {
    if (state !== next) {
      state = next;
      onStateChange(next);
    }
  };

  const stopLoops = () => {
    if (interval !== null) {
      timers.clearInterval(interval);
      interval = null;
    }

    if (frame !== null) {
      timers.cancelAnimationFrame(frame);
      frame = null;
    }
  };

  const timeOfSlot = (current, slot) => current.startTime + slot * current.secondsPerSlot;

  const schedule = (current) => {
    const horizon = engine.currentTime + SCHEDULE_AHEAD_SECONDS;
    const { notes } = current.song;

    while (current.nextNote < notes.length && timeOfSlot(current, notes[current.nextNote].slot) < horizon) {
      const note = notes[current.nextNote];
      const time = timeOfSlot(current, note.slot);

      current.session.playNote({
        frequency: note.frequency,
        velocity: note.velocity,
        voice: note.voice,
        startTime: time,
        durationSeconds: note.durationSlots * current.secondsPerSlot,
      });

      if (note.week !== null) {
        current.due.push({ note, time });
      }

      current.nextNote += 1;
    }
  };

  const progressAt = (current, now) => {
    const elapsed = Math.min(Math.max(now - current.startTime, 0), current.duration);

    return { position: elapsed / current.duration, elapsed, duration: current.duration };
  };

  // The end is reported before the state goes idle, so a listener can tell the song ended rather
  // than being stopped.
  const finish = (current) => {
    token += 1;

    const myToken = token;

    stopLoops();
    current.session.release();
    run = null;
    onEnd();

    // Unless the listener started playing again.
    if (myToken === token) {
      setState(PlayerState.IDLE);
    }
  };

  const tick = (current, myToken) => {
    frame = null;

    const now = engine.currentTime;

    while (current.due.length && current.due[0].time <= now) {
      const { note, time } = current.due.shift();

      if (now - time <= STALE_NOTE_SECONDS) {
        onNote(note);

        // A listener may have stopped or restarted playback.
        if (myToken !== token) {
          return;
        }
      }
    }

    onProgress(progressAt(current, now));

    if (myToken !== token) {
      return;
    }

    if (now >= current.startTime + current.duration) {
      finish(current);
      return;
    }

    frame = timers.requestAnimationFrame(() => tick(current, myToken));
  };

  const startLoops = (current, myToken) => {
    schedule(current);
    interval = timers.setInterval(() => schedule(current), SCHEDULE_INTERVAL_MS);
    frame = timers.requestAnimationFrame(() => tick(current, myToken));
  };

  const stop = () => {
    token += 1;
    stopLoops();
    run?.session.stop();
    run = null;
    setState(PlayerState.IDLE);
  };

  const fail = (error, myToken) => {
    if (myToken === token) {
      stop();
      onError(error);
    }
  };

  /**
   * Plays a song from the start, replacing anything playing. Call it from a user gesture.
   * Resolves once the music has started, or as soon as starting failed or was cancelled.
   */
  const play = async (song) => {
    if (!song || !Array.isArray(song.notes) || !(song.daysPerSecond > 0) || !(song.slotCount > 0)) {
      throw new TypeError('play() needs a song from generateSong().');
    }

    stop();

    const myToken = token;

    setState(PlayerState.STARTING);

    try {
      await engine.unlock();
    } catch (error) {
      fail(error, myToken);
      return;
    }

    // Stopped, or replaced by another play(), while audio was unlocking.
    if (myToken !== token) {
      return;
    }

    const secondsPerSlot = 1 / song.daysPerSecond;

    run = {
      song,
      session: engine.createSession(),
      secondsPerSlot,
      startTime: engine.currentTime + LEAD_IN_SECONDS,
      duration: song.slotCount * secondsPerSlot,
      nextNote: 0,
      due: [],
    };
    setState(PlayerState.PLAYING);
    startLoops(run, myToken);
  };

  const pause = async () => {
    if (state !== PlayerState.PLAYING) {
      return;
    }

    const myToken = token;

    stopLoops();
    setState(PlayerState.PAUSED);

    try {
      await engine.suspend();
    } catch (error) {
      fail(error, myToken);
    }
  };

  const resume = async () => {
    if (state !== PlayerState.PAUSED) {
      return;
    }

    const myToken = token;
    const current = run;

    setState(PlayerState.PLAYING);

    try {
      await engine.resume();
    } catch (error) {
      fail(error, myToken);
      return;
    }

    // Stopped, or paused again, while the context was resuming.
    if (myToken === token && state === PlayerState.PLAYING && interval === null) {
      startLoops(current, myToken);
    }
  };

  return {
    play,
    pause,
    resume,
    stop,
    /** Stops playback for good. The engine is the caller's, so it is left open. */
    destroy: stop,
    get state() {
      return state;
    },
  };
};
