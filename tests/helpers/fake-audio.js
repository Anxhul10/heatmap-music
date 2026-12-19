// A stand-in for the parts of the Web Audio API the engine uses. It records the audio graph and
// what was scheduled, and its clock only moves when a test moves it.

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.events = [];
  }

  record(type, value, time) {
    this.events.push({ type, value, time });
    return this;
  }

  setValueAtTime(value, time) {
    return this.record('set', value, time);
  }

  linearRampToValueAtTime(value, time) {
    return this.record('linear', value, time);
  }

  exponentialRampToValueAtTime(value, time) {
    if (value <= 0) {
      throw new RangeError('Exponential ramps need a positive value.');
    }
    return this.record('exponential', value, time);
  }

  setTargetAtTime(value, time) {
    return this.record('target', value, time);
  }

  cancelScheduledValues(time) {
    return this.record('cancel', null, time);
  }
}

class FakeNode {
  constructor(context, kind) {
    this.context = context;
    this.kind = kind;
    this.outputs = new Set();
    this.isDisconnected = false;
    context.nodes.push(this);
  }

  connect(node) {
    this.outputs.add(node);
    this.isDisconnected = false;
    return node;
  }

  disconnect() {
    this.outputs.clear();
    this.isDisconnected = true;
  }
}

class FakeOscillator extends FakeNode {
  constructor(context) {
    super(context, 'oscillator');
    this.type = 'sine';
    this.frequency = new FakeParam(440);
    this.startTime = null;
    this.stopTime = null;
    this.listeners = new Set();
  }

  start(time) {
    this.startTime = time;
  }

  stop(time) {
    if (this.startTime === null) {
      throw new Error('InvalidStateError: not started');
    }
    this.stopTime = time;
  }

  addEventListener(type, listener) {
    if (type === 'ended') {
      this.listeners.add(listener);
    }
  }

  removeEventListener(type, listener) {
    this.listeners.delete(listener);
  }

  // What the browser does once the oscillator's stop time passes.
  end() {
    [...this.listeners].forEach((listener) => listener());
  }
}

export const createFakeAudio = ({ allowResume = true } = {}) => {
  const instances = [];

  class FakeAudioContext {
    constructor() {
      this.state = 'suspended';
      this.currentTime = 0;
      this.nodes = [];
      this.destination = new FakeNode(this, 'destination');
      this.calls = [];
      instances.push(this);
    }

    resume() {
      this.calls.push('resume');
      if (allowResume && this.state !== 'closed') {
        this.state = 'running';
      }
      return Promise.resolve();
    }

    suspend() {
      this.calls.push('suspend');
      this.state = 'suspended';
      return Promise.resolve();
    }

    close() {
      this.calls.push('close');
      this.state = 'closed';
      return Promise.resolve();
    }

    createGain() {
      const node = new FakeNode(this, 'gain');
      node.gain = new FakeParam(1);
      return node;
    }

    createBiquadFilter() {
      const node = new FakeNode(this, 'filter');
      node.frequency = new FakeParam(350);
      node.Q = new FakeParam(1);
      return node;
    }

    createDynamicsCompressor() {
      const node = new FakeNode(this, 'compressor');
      node.threshold = new FakeParam(-24);
      node.ratio = new FakeParam(12);
      return node;
    }

    createOscillator() {
      return new FakeOscillator(this);
    }

    oscillators() {
      return this.nodes.filter(({ kind }) => kind === 'oscillator');
    }
  }

  return { AudioContextClass: FakeAudioContext, instances };
};

// Timers and animation frames that only run when a test runs them.
export const createManualTimers = () => {
  let nextId = 1;
  const intervals = new Map();
  const frames = new Map();

  return {
    setInterval: (callback) => {
      const id = nextId++;
      intervals.set(id, callback);
      return id;
    },
    clearInterval: (id) => intervals.delete(id),
    requestAnimationFrame: (callback) => {
      const id = nextId++;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame: (id) => frames.delete(id),
    get intervalCount() {
      return intervals.size;
    },
    get frameCount() {
      return frames.size;
    },
    runIntervals: () => [...intervals.values()].forEach((callback) => callback()),
    runFrames: () => {
      const due = [...frames.values()];
      frames.clear();
      due.forEach((callback) => callback(0));
    },
  };
};
