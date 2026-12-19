// Stand-ins for the browser features jsdom lacks: Web Animations, ResizeObserver, layout and
// matchMedia. Each records enough to check behaviour, not implementation.
import { vi } from 'vitest';

class FakeAnimation {
  constructor(element, keyframes, options) {
    this.element = element;
    this.keyframes = keyframes;
    this.options = typeof options === 'number' ? { duration: options } : { ...options };
    this.playState = 'running';
    this.listeners = new Map();
  }

  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  pause() {
    if (this.playState === 'running') {
      this.playState = 'paused';
    }
  }

  play() {
    if (this.playState === 'paused') {
      this.playState = 'running';
    }
  }

  cancel() {
    this.playState = 'idle';
  }

  // What the browser does when the animation's time runs out.
  finish() {
    if (this.playState === 'idle') {
      return;
    }
    this.playState = 'finished';
    (this.listeners.get('finish') ?? []).forEach((listener) => listener());
  }

  // Still affecting the element: running, paused, or finished but filling forwards.
  get isInEffect() {
    if (this.playState === 'idle') {
      return false;
    }
    return this.playState !== 'finished' || ['forwards', 'both'].includes(this.options.fill);
  }
}

/** Patches Element.prototype.animate. Returns every animation made, for inspection. */
export const installFakeAnimations = () => {
  const animations = [];

  Element.prototype.animate = function animate(keyframes, options) {
    const animation = new FakeAnimation(this, keyframes, options);

    animations.push(animation);
    return animation;
  };

  return {
    animations,
    inEffectOn: (element) => animations.filter((animation) => animation.element === element && animation.isInEffect),
    inEffect: () => animations.filter((animation) => animation.isInEffect),
  };
};

export const createFakeResizeObserver = () => {
  const instances = [];

  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = new Set();
      this.isDisconnected = false;
      instances.push(this);
    }

    observe(target) {
      this.targets.add(target);
    }

    disconnect() {
      this.targets.clear();
      this.isDisconnected = true;
    }

    trigger() {
      if (!this.isDisconnected) {
        this.callback([]);
      }
    }
  }

  return { ResizeObserverClass: FakeResizeObserver, instances };
};

const rect = (left, top, width, height) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
  x: left,
  y: top,
  toJSON() {
    return this;
  },
});

/**
 * Lays out `cells[week][weekday]` in a grid inside `container`, with fractional sizes, by stubbing
 * getBoundingClientRect. Call again to simulate a resize.
 */
export const layOutCalendar = (container, cells, { left = 40.25, top = 20, cellSize = 10.4, gap = 3.15 } = {}) => {
  const pitch = cellSize + gap;

  container.getBoundingClientRect = () => rect(left - 30, top - 10, 600, 120);
  cells.forEach((week, weekIndex) =>
    week.forEach((cell, weekday) => {
      if (cell) {
        cell.getBoundingClientRect = () => rect(left + weekIndex * pitch, top + weekday * pitch, cellSize, cellSize);
      }
    }),
  );

  return { originX: left - 30, originY: top - 10, firstLeft: left, pitch, cellSize, top };
};

/** Makes matchMedia report reduced motion, or not. */
export const mockReducedMotion = (reduce) => {
  window.matchMedia = vi.fn((query) => ({
    matches: reduce && query.includes('prefers-reduced-motion: reduce'),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
};

/** Makes every shadow root open, so tests can reach inside the closed one the controls use. */
export const openShadowRoots = () => {
  const attachShadow = Element.prototype.attachShadow;

  return vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function attach(init) {
    return attachShadow.call(this, { ...init, mode: 'open' });
  });
};
