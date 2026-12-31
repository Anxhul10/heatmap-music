import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioBlockedError, OUTPUT_GAIN_DB, createAudioEngine } from '../../src/music/audio-engine.js';
import { createFakeAudio } from '../helpers/fake-audio.js';

const note = (overrides = {}) => ({
  frequency: 440,
  velocity: 0.8,
  voice: 'pluck',
  startTime: 1,
  durationSeconds: 0.2,
  ...overrides,
});

describe('createAudioEngine', () => {
  let audio;
  let engine;

  beforeEach(() => {
    vi.useFakeTimers();
    audio = createFakeAudio();
    engine = createAudioEngine({ AudioContextClass: audio.AudioContextClass });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates no audio context until it is needed', () => {
    expect(audio.instances).toHaveLength(0);
  });

  it('creates one audio context, however often it is unlocked', async () => {
    await engine.unlock();
    await engine.unlock();
    engine.createSession();

    expect(audio.instances).toHaveLength(1);
    expect(audio.instances[0].state).toBe('running');
  });

  it('reports audio the browser keeps locked', async () => {
    const locked = createFakeAudio({ allowResume: false });
    const lockedEngine = createAudioEngine({ AudioContextClass: locked.AudioContextClass });

    await expect(lockedEngine.unlock()).rejects.toBeInstanceOf(AudioBlockedError);
  });

  it('gives up on an unlock that never settles', async () => {
    const hanging = createFakeAudio();

    hanging.AudioContextClass.prototype.resume = () => new Promise(() => {});
    const hangingEngine = createAudioEngine({ AudioContextClass: hanging.AudioContextClass });
    const unlocking = expect(hangingEngine.unlock()).rejects.toBeInstanceOf(AudioBlockedError);

    await vi.advanceTimersByTimeAsync(1500);
    await unlocking;
  });

  it('reports a browser without Web Audio', async () => {
    const unsupported = createAudioEngine({ AudioContextClass: null });

    expect(unsupported.isSupported).toBe(false);
    await expect(unsupported.unlock()).rejects.toThrow(/Web Audio/);
  });

  describe('playing a note', () => {
    let context;
    let session;

    beforeEach(async () => {
      await engine.unlock();
      [context] = audio.instances;
      session = engine.createSession();
    });

    it('starts it on time, and stops it once it has rung out', () => {
      session.playNote(note());
      const [oscillator] = context.oscillators();

      expect(oscillator.startTime).toBe(1);
      expect(oscillator.stopTime).toBeGreaterThan(1.2);
      expect(oscillator.frequency.value).toBe(440);
    });

    it('adds marimba overtones to a bell', () => {
      session.playNote(note({ voice: 'bell' }));

      expect(context.oscillators().map(({ frequency }) => frequency.value)).toEqual([440, 440 * 4, 440 * 10]);
    });

    it('plays louder notes louder', () => {
      session.playNote(note({ velocity: 0.3 }));
      session.playNote(note({ velocity: 1 }));
      const peaks = context.nodes
        .filter(({ kind, gain }) => kind === 'gain' && gain.events.some(({ type }) => type === 'linear'))
        .map(({ gain }) => gain.events.find(({ type }) => type === 'linear').value);

      expect(peaks[0]).toBeLessThan(peaks[1]);
    });

    it('releases its nodes once it has played', () => {
      session.playNote(note({ voice: 'bell' }));
      const nodesBefore = context.nodes.filter(({ kind }) => kind !== 'destination' && kind !== 'compressor');

      context.oscillators().forEach((oscillator) => oscillator.end());

      // The master gain, the makeup gain and the session bus stay; everything the note made is
      // disconnected.
      const noteNodes = nodesBefore.slice(3);
      expect(noteNodes.every(({ isDisconnected }) => isDisconnected)).toBe(true);
    });

    it('rejects an unknown voice', () => {
      expect(() => session.playNote(note({ voice: 'kazoo' }))).toThrow(TypeError);
    });
  });

  describe('stopping a session', () => {
    let context;
    let session;

    beforeEach(async () => {
      await engine.unlock();
      [context] = audio.instances;
      context.currentTime = 0.5;
      session = engine.createSession();
      session.playNote(note({ startTime: 0.4 }));
      session.playNote(note({ startTime: 2 }));
      session.stop();
    });

    it('cancels every note, including those not yet started', () => {
      expect(context.oscillators().every(({ stopTime }) => stopTime <= 0.6)).toBe(true);
    });

    it('fades out, then disconnects its bus', () => {
      const bus = context.nodes.find(({ kind, outputs }) => kind === 'gain' && [...outputs].some((node) => node.kind === 'gain'));

      expect(bus.gain.events.at(-1)).toMatchObject({ type: 'linear', time: expect.closeTo(0.56) });
      expect(bus.isDisconnected).toBe(false);
      vi.advanceTimersByTime(200);
      expect(bus.isDisconnected).toBe(true);
    });

    it('refuses further notes', () => {
      expect(() => session.playNote(note())).toThrow(/ended/);
    });
  });

  it('lets a released session ring out before disconnecting it', async () => {
    await engine.unlock();
    const session = engine.createSession();

    session.playNote(note());
    session.release(1);
    vi.advanceTimersByTime(999);
    expect(audio.instances[0].oscillators()[0].stopTime).toBeGreaterThan(1);
    expect(session.isOpen).toBe(false);
  });

  it('lifts the whole mix by a fixed makeup gain after the compressor', async () => {
    await engine.unlock();
    const [context] = audio.instances;
    const [master, output] = context.nodes.filter(({ kind }) => kind === 'gain');
    const compressor = context.nodes.find(({ kind }) => kind === 'compressor');

    // A modest lift: enough to hear, small enough to keep headroom.
    expect(OUTPUT_GAIN_DB).toBeGreaterThan(2.5);
    expect(OUTPUT_GAIN_DB).toBeLessThanOrEqual(4.5);
    expect(output.gain.value).toBeCloseTo(10 ** (OUTPUT_GAIN_DB / 20));
    expect([...master.outputs]).toEqual([compressor]);
    expect([...compressor.outputs]).toEqual([output]);
    expect([...output.outputs]).toEqual([context.destination]);
    // The volume still sets only the master gain.
    expect(master.gain.value).toBe(0.7);
  });

  it('changes the volume smoothly, within 0 to 1', async () => {
    await engine.unlock();
    engine.setVolume(0.25);
    engine.setVolume(7);

    const master = audio.instances[0].nodes.find(({ kind }) => kind === 'gain');

    expect(master.gain.events.map(({ value }) => value)).toEqual([0.25, 1]);
    expect(engine.volume).toBe(1);
  });

  it('applies a volume set before audio started', async () => {
    engine.setVolume(0.2);
    await engine.unlock();

    expect(audio.instances[0].nodes.find(({ kind }) => kind === 'gain').gain.value).toBe(0.2);
  });

  it('suspends and resumes the audio clock', async () => {
    await engine.unlock();
    await engine.suspend();
    expect(audio.instances[0].state).toBe('suspended');
    await engine.resume();
    expect(audio.instances[0].state).toBe('running');
  });

  it('closes its context when destroyed, and can start afresh', async () => {
    await engine.unlock();
    engine.createSession();
    await engine.destroy();

    expect(audio.instances[0].state).toBe('closed');
    await engine.unlock();
    expect(audio.instances).toHaveLength(2);
  });
});
