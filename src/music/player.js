// Plays a generated song on an audio engine, and reports what is sounding as it sounds, so
// visuals can follow. It knows nothing about the page.
//
// A song is a sequence of steps, one per calendar week. All of a step's notes are scheduled for
// the same moment and sound together; the next step starts when the step's time is up.
//
// Timing follows the audio clock, never timers: steps are scheduled a little ahead on the clock,
// and a frame loop reports each step once the clock reaches it. Pausing suspends the audio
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
 *   onStep?: ({ step, notes }) => void, // a week starts sounding now; `notes` are its days' notes
 *   onProgress?: ({ position, elapsed, duration }) => void,   // every frame while playing
 *   onStateChange?: (state) => void,
 *   onEnd?: () => void,               // the song played to the end
 *   onError?: (error) => void,        // audio failed to start or resume
 *   timers?: object,
 * }} options
 */
export const createPlayer = ({
  engine,
  onStep = noop,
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

  const timeOfStep = (current, step) => current.startTime + step * current.secondsPerStep;

  // Schedules each step whose time falls within the look-ahead: all of its notes at once.
  const schedule = (current) => {
    const horizon = engine.currentTime + SCHEDULE_AHEAD_SECONDS;

    while (current.nextStep < current.steps.length && timeOfStep(current, current.nextStep) < horizon) {
      const step = current.nextStep;
      const time = timeOfStep(current, step);
      const notes = current.steps[step];

      notes.forEach((note) =>
        current.session.playNote({
          frequency: note.frequency,
          velocity: note.velocity,
          voice: note.voice,
          startTime: time,
          durationSeconds: note.durationSteps * current.secondsPerStep,
        }),
      );
      current.due.push({ step, time, notes: notes.filter(({ week }) => week !== null) });
      current.nextStep += 1;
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
    let reached = null;

    // Only the step sounding now is reported. Steps the clock passed while frames were stopped
    // (a hidden tab) are skipped, rather than all lighting up at once when it comes back.
    while (current.due.length && current.due[0].time <= now) {
      reached = current.due.shift();
    }

    if (reached) {
      onStep({ step: reached.step, notes: reached.notes });

      // A listener may have stopped or restarted playback.
      if (myToken !== token) {
        return;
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
    if (!song || !Array.isArray(song.notes) || !(song.weeksPerSecond > 0) || !Number.isInteger(song.stepCount) || song.stepCount < 1) {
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

    const secondsPerStep = 1 / song.weeksPerSecond;
    // Every step, empty ones included, so silent weeks still take their time and are reported.
    const steps = Array.from({ length: song.stepCount }, () => []);

    song.notes.forEach((note) => steps[note.step]?.push(note));

    run = {
      steps,
      session: engine.createSession(),
      secondsPerStep,
      startTime: engine.currentTime + LEAD_IN_SECONDS,
      duration: song.stepCount * secondsPerStep,
      nextStep: 0,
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
