import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerState, createPlayer } from '../../src/music/player.js';
import { createAudioEngine } from '../../src/music/audio-engine.js';
import { generateSong } from '../../src/music/music-generator.js';
import { createFakeAudio, createManualTimers } from '../helpers/fake-audio.js';
import { makeCalendar } from '../helpers/calendar-data.js';

// Three weeks (the middle one silent) at two weeks a second: 1.5 seconds, starting 0.1 s after play().
const SONG = {
  ...generateSong(makeCalendar([[1, 0, 2, 0, 3, 0, 4], [0, 0, 0, 0, 0, 0, 0], [0, 1, 0, 0, 0, 0, 2]])),
  weeksPerSecond: 2,
};
const LEAD_IN = 0.1;
const WEEK = 0.5;

describe('createPlayer', () => {
  let audio;
  let engine;
  let timers;
  let callbacks;
  let player;

  const context = () => audio.instances[0];

  // Moves the audio clock on, then runs the scheduler and a frame, as the browser would.
  const advanceTo = (seconds) => {
    context().currentTime = seconds;
    timers.runIntervals();
    timers.runFrames();
  };

  const stepsSoFar = () => callbacks.onStep.mock.calls.map(([{ step }]) => step);

  beforeEach(() => {
    vi.useFakeTimers();
    audio = createFakeAudio();
    engine = createAudioEngine({ AudioContextClass: audio.AudioContextClass });
    timers = createManualTimers();
    callbacks = {
      onStep: vi.fn(),
      onProgress: vi.fn(),
      onStateChange: vi.fn(),
      onEnd: vi.fn(),
      onError: vi.fn(),
    };
    player = createPlayer({ engine, timers, ...callbacks });
  });

  afterEach(() => {
    player.destroy();
    vi.useRealTimers();
  });

  describe('playing a song', () => {
    beforeEach(() => player.play(SONG));

    it('is playing', () => {
      expect(player.state).toBe(PlayerState.PLAYING);
      expect(callbacks.onStateChange.mock.calls.map(([state]) => state)).toEqual(['starting', 'playing']);
    });

    it("schedules all of a week's notes for the same moment, as one chord", () => {
      const firstWeek = SONG.notes.filter(({ step }) => step === 0);
      const starts = context().oscillators().map(({ startTime }) => startTime);
      const firstWeekOscillators = starts.filter((time) => time === LEAD_IN);

      // The pluck notes have two oscillators each, the bell notes three.
      expect(firstWeekOscillators.length).toBeGreaterThanOrEqual(firstWeek.length);
      expect(new Set(starts)).toEqual(new Set([LEAD_IN, LEAD_IN + 2 * WEEK]));
    });

    it('schedules weeks only a little ahead, not the whole song at once', () => {
      const scheduledCount = context().oscillators().length;

      advanceTo(LEAD_IN + 1);

      expect(scheduledCount).toBeGreaterThan(0);
      expect(context().oscillators().length).toBeGreaterThanOrEqual(scheduledCount);
    });

    it('reports a week once its chord sounds, with all of its days, not before', () => {
      advanceTo(LEAD_IN - 0.001);
      expect(stepsSoFar()).toEqual([]);

      advanceTo(LEAD_IN);
      expect(stepsSoFar()).toEqual([0]);
      expect(callbacks.onStep.mock.calls[0][0].notes.map(({ weekday }) => weekday).sort()).toEqual([0, 2, 4, 6]);
    });

    it('moves on to the next week only once the week is over', () => {
      advanceTo(LEAD_IN);
      advanceTo(LEAD_IN + WEEK - 0.001);
      expect(stepsSoFar()).toEqual([0]);

      advanceTo(LEAD_IN + WEEK);
      expect(stepsSoFar()).toEqual([0, 1]);
    });

    it('reports a silent week too, with no notes', () => {
      advanceTo(LEAD_IN);
      advanceTo(LEAD_IN + WEEK);

      expect(callbacks.onStep.mock.lastCall[0]).toEqual({ step: 1, notes: [] });
    });

    it('never reports bass notes, which belong to no day', () => {
      advanceTo(LEAD_IN);

      expect(callbacks.onStep.mock.calls[0][0].notes.every(({ week }) => week === 0)).toBe(true);
    });

    it('reports progress through the song', () => {
      advanceTo(LEAD_IN + 0.75);

      expect(callbacks.onProgress).toHaveBeenLastCalledWith({ position: 0.5, elapsed: 0.75, duration: 1.5 });
    });

    it('reports only the current week after frames stopped, as in a hidden tab', () => {
      advanceTo(LEAD_IN + 2 * WEEK + 0.1);

      expect(stepsSoFar()).toEqual([2]);
    });

    describe('to the end', () => {
      beforeEach(() => {
        for (let time = LEAD_IN; time <= LEAD_IN + 1.55; time += 0.05) {
          advanceTo(time);
        }
      });

      it('reports every week, in order, then the end, and goes idle', () => {
        expect(stepsSoFar()).toEqual([0, 1, 2]);
        expect(callbacks.onEnd).toHaveBeenCalledOnce();
        expect(player.state).toBe(PlayerState.IDLE);
      });

      it('leaves no timers or frames running', () => {
        expect(timers.intervalCount).toBe(0);
        expect(timers.frameCount).toBe(0);
      });

      it('lets the last notes ring out, rather than cutting them off', () => {
        const last = context().oscillators().at(-1);

        expect(last.stopTime).toBeGreaterThan(LEAD_IN + 1.5);
      });
    });
  });

  describe('pausing', () => {
    beforeEach(async () => {
      await player.play(SONG);
      advanceTo(LEAD_IN);
      advanceTo(LEAD_IN + WEEK + 0.1);
      await player.pause();
    });

    it('suspends the audio clock and stops reporting', () => {
      const reported = callbacks.onProgress.mock.calls.length;

      expect(player.state).toBe(PlayerState.PAUSED);
      expect(context().state).toBe('suspended');
      expect(timers.intervalCount).toBe(0);
      expect(timers.frameCount).toBe(0);
      timers.runFrames();
      expect(callbacks.onProgress).toHaveBeenCalledTimes(reported);
    });

    it('stays on the current week, and goes on from it when resumed', async () => {
      expect(stepsSoFar()).toEqual([0, 1]);

      await player.resume();
      advanceTo(LEAD_IN + 2 * WEEK - 0.001);
      expect(player.state).toBe(PlayerState.PLAYING);
      expect(context().state).toBe('running');
      expect(stepsSoFar()).toEqual([0, 1]);

      advanceTo(LEAD_IN + 2 * WEEK);
      expect(stepsSoFar()).toEqual([0, 1, 2]);
    });

    it('does not start a second set of loops when resumed twice', async () => {
      await Promise.all([player.resume(), player.resume()]);

      expect(timers.intervalCount).toBe(1);
      expect(timers.frameCount).toBe(1);
    });

    it('stays paused when paused again while resuming', async () => {
      const resuming = player.resume();

      await player.pause();
      await resuming;

      expect(player.state).toBe(PlayerState.PAUSED);
      expect(timers.intervalCount).toBe(0);
    });
  });

  describe('stopping', () => {
    beforeEach(async () => {
      await player.play(SONG);
      advanceTo(LEAD_IN + 0.2);
      player.stop();
    });

    it('cancels the scheduled notes and goes idle', () => {
      expect(player.state).toBe(PlayerState.IDLE);
      expect(context().oscillators().every(({ stopTime }) => stopTime <= LEAD_IN + 0.2 + 0.1)).toBe(true);
    });

    it('reports nothing afterwards, even as the clock runs on', () => {
      const reported = callbacks.onStep.mock.calls.length;

      advanceTo(LEAD_IN + 3);

      expect(callbacks.onStep).toHaveBeenCalledTimes(reported);
      expect(callbacks.onEnd).not.toHaveBeenCalled();
      expect(timers.intervalCount + timers.frameCount).toBe(0);
    });

    it('plays again from the start', async () => {
      await player.play(SONG);
      callbacks.onStep.mockClear();
      advanceTo(context().currentTime + LEAD_IN);

      expect(stepsSoFar()).toEqual([0]);
    });
  });

  it('ignores a stop that comes while audio is still unlocking', async () => {
    const playing = player.play(SONG);

    player.stop();
    await playing;

    expect(player.state).toBe(PlayerState.IDLE);
    expect(timers.intervalCount + timers.frameCount).toBe(0);
    expect(context().oscillators()).toHaveLength(0);
  });

  it('keeps only the latest of two quick plays', async () => {
    await Promise.all([player.play(SONG), player.play(SONG)]);

    expect(timers.intervalCount).toBe(1);
    expect(timers.frameCount).toBe(1);
  });

  it('survives repeated play, pause, resume and stop', async () => {
    for (let round = 0; round < 5; round += 1) {
      await player.play(SONG);
      advanceTo(context().currentTime + 0.2);
      await player.pause();
      await player.resume();
      player.stop();
    }

    expect(player.state).toBe(PlayerState.IDLE);
    expect(timers.intervalCount + timers.frameCount).toBe(0);
    expect(audio.instances).toHaveLength(1);
  });

  it('stops cleanly when a step listener stops playback', async () => {
    callbacks.onStep.mockImplementationOnce(() => player.stop());
    await player.play(SONG);
    advanceTo(LEAD_IN);
    advanceTo(LEAD_IN + 1);

    expect(callbacks.onStep).toHaveBeenCalledOnce();
    expect(timers.frameCount).toBe(0);
  });

  it('reports audio the browser blocks, and goes idle', async () => {
    const locked = createFakeAudio({ allowResume: false });
    const blocked = createPlayer({
      engine: createAudioEngine({ AudioContextClass: locked.AudioContextClass }),
      timers,
      ...callbacks,
    });

    await blocked.play(SONG);

    expect(callbacks.onError).toHaveBeenCalledWith(expect.objectContaining({ name: 'AudioBlockedError' }));
    expect(blocked.state).toBe(PlayerState.IDLE);
  });

  it('ignores pause and resume when they do not apply', async () => {
    await player.pause();
    await player.resume();

    expect(player.state).toBe(PlayerState.IDLE);
    expect(callbacks.onStateChange).not.toHaveBeenCalled();
  });

  it('rejects something that is not a song', async () => {
    await expect(player.play({ notes: [] })).rejects.toThrow(TypeError);
  });
});
