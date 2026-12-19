import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PlayerState, createPlayer } from '../../src/music/player.js';
import { createAudioEngine } from '../../src/music/audio-engine.js';
import { generateSong } from '../../src/music/music-generator.js';
import { createFakeAudio, createManualTimers } from '../helpers/fake-audio.js';
import { makeCalendar } from '../helpers/calendar-data.js';

// Two weeks, 7 days a second: 14 slots, 2 seconds, starting 0.1 s after play().
const SONG = { ...generateSong(makeCalendar([[1, 0, 2, 0, 3, 0, 4], [0, 1, 0, 0, 0, 0, 2]])), daysPerSecond: 7 };
const LEAD_IN = 0.1;
const SLOT = 1 / 7;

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

  const notesSoFar = () => callbacks.onNote.mock.calls.map(([note]) => note.slot);

  beforeEach(() => {
    vi.useFakeTimers();
    audio = createFakeAudio();
    engine = createAudioEngine({ AudioContextClass: audio.AudioContextClass });
    timers = createManualTimers();
    callbacks = {
      onNote: vi.fn(),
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

    it('schedules notes ahead on the audio clock, at their slots', () => {
      const firstNote = SONG.notes.find(({ voice }) => voice !== 'bass');
      const starts = context().oscillators().map(({ startTime }) => startTime);

      expect(starts).toContain(LEAD_IN + firstNote.slot * SLOT);
      // Not the whole song at once: the second week is more than the look-ahead away.
      expect(Math.max(...starts)).toBeLessThan(LEAD_IN + 1.3);
    });

    it('reports each day once its note sounds, not before', () => {
      advanceTo(LEAD_IN - 0.001);
      expect(notesSoFar()).toEqual([]);

      advanceTo(LEAD_IN);
      advanceTo(LEAD_IN + 2 * SLOT - 0.001);
      expect(notesSoFar()).toEqual([0]);

      advanceTo(LEAD_IN + 2 * SLOT);
      expect(notesSoFar()).toEqual([0, 2]);
      expect(callbacks.onNote.mock.calls[1][0]).toMatchObject({ week: 0, weekday: 2 });
    });

    it('never reports bass notes, which belong to no day', () => {
      advanceTo(LEAD_IN + 1);

      expect(callbacks.onNote.mock.calls.every(([note]) => note.week !== null)).toBe(true);
    });

    it('reports progress through the song', () => {
      advanceTo(LEAD_IN + 0.5);

      expect(callbacks.onProgress).toHaveBeenLastCalledWith({ position: 0.25, elapsed: 0.5, duration: 2 });
    });

    it('skips notes it is too late to show, as after a hidden tab', () => {
      advanceTo(LEAD_IN + 6 * SLOT);

      expect(notesSoFar()).toEqual([6]);
    });

    describe('to the end', () => {
      beforeEach(() => {
        for (let time = LEAD_IN; time <= LEAD_IN + 2.05; time += 0.05) {
          advanceTo(time);
        }
      });

      it('reports every day and the end, and goes idle', () => {
        expect(notesSoFar()).toEqual([0, 2, 4, 6, 8, 13]);
        expect(callbacks.onEnd).toHaveBeenCalledOnce();
        expect(player.state).toBe(PlayerState.IDLE);
      });

      it('leaves no timers or frames running', () => {
        expect(timers.intervalCount).toBe(0);
        expect(timers.frameCount).toBe(0);
      });

      it('lets the last notes ring out, rather than cutting them off', () => {
        const last = context().oscillators().at(-1);

        expect(last.stopTime).toBeGreaterThan(LEAD_IN + 2);
      });
    });
  });

  describe('pausing', () => {
    beforeEach(async () => {
      await player.play(SONG);
      advanceTo(LEAD_IN + 0.3);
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

    it('carries on from the same point when resumed', async () => {
      await player.resume();
      advanceTo(LEAD_IN + 0.3 + 0.01);

      expect(player.state).toBe(PlayerState.PLAYING);
      expect(context().state).toBe('running');
      expect(callbacks.onProgress.mock.lastCall[0].elapsed).toBeCloseTo(0.31);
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
      const reported = callbacks.onNote.mock.calls.length;

      advanceTo(LEAD_IN + 3);

      expect(callbacks.onNote).toHaveBeenCalledTimes(reported);
      expect(callbacks.onEnd).not.toHaveBeenCalled();
      expect(timers.intervalCount + timers.frameCount).toBe(0);
    });

    it('plays again from the start', async () => {
      await player.play(SONG);
      callbacks.onNote.mockClear();
      advanceTo(context().currentTime + LEAD_IN);

      expect(notesSoFar()).toEqual([0]);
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

  it('stops cleanly when a note listener stops playback', async () => {
    callbacks.onNote.mockImplementationOnce(() => player.stop());
    await player.play(SONG);
    advanceTo(LEAD_IN + 1);

    expect(callbacks.onNote).toHaveBeenCalledOnce();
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
