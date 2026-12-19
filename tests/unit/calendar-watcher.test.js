import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchCalendars } from '../../src/content/calendar-watcher.js';

const SELECTOR = 'table.calendar';

// Lets the MutationObserver and the scan it schedules run.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const addCalendar = (parent = document.body) => {
  const table = document.createElement('table');

  table.className = 'calendar';
  parent.append(table);

  return table;
};

describe('watchCalendars', () => {
  let stop;
  let cleanups;
  let onCalendar;

  const watch = () => {
    stop = watchCalendars({ root: document.body, selector: SELECTOR, onCalendar });
  };

  beforeEach(() => {
    document.body.innerHTML = '';
    cleanups = new Map();
    onCalendar = vi.fn((table) => {
      const cleanup = vi.fn();

      cleanups.set(table, cleanup);

      return cleanup;
    });
  });

  afterEach(() => {
    stop?.();
    stop = null;
  });

  it('mounts a calendar already on the page', () => {
    const table = addCalendar();

    watch();

    expect(onCalendar).toHaveBeenCalledExactlyOnceWith(table);
  });

  it('mounts a calendar that arrives later, once', async () => {
    watch();
    const table = addCalendar();
    await settle();
    document.body.append(document.createElement('p'));
    await settle();

    expect(onCalendar).toHaveBeenCalledExactlyOnceWith(table);
  });

  it('cleans up a calendar once it leaves the page', async () => {
    const table = addCalendar();

    watch();
    table.remove();
    await settle();

    expect(cleanups.get(table)).toHaveBeenCalledOnce();
  });

  it('swaps over to a calendar that replaces another, as switching years does', async () => {
    const container = document.createElement('div');
    const oldTable = addCalendar(container);

    document.body.append(container);
    watch();

    const newTable = document.createElement('table');
    newTable.className = 'calendar';
    oldTable.replaceWith(newTable);
    await settle();

    expect(cleanups.get(oldTable)).toHaveBeenCalledOnce();
    expect(onCalendar).toHaveBeenLastCalledWith(newTable);
    expect(cleanups.get(newTable)).not.toHaveBeenCalled();
  });

  it('cleans up and stops watching when stopped', async () => {
    const table = addCalendar();

    watch();
    stop();
    addCalendar();
    await settle();

    expect(cleanups.get(table)).toHaveBeenCalledOnce();
    expect(onCalendar).toHaveBeenCalledOnce();
  });

  describe('when Turbo is about to cache the page', () => {
    let table;

    beforeEach(async () => {
      table = addCalendar();
      watch();
      document.dispatchEvent(new Event('turbo:before-cache'));
      // Cleaning up changes the page, which must not mount the calendar again before the
      // snapshot is taken.
      document.body.append(document.createElement('p'));
      await settle();
    });

    it('cleans up, and mounts nothing in the meantime', () => {
      expect(cleanups.get(table)).toHaveBeenCalledOnce();
      expect(onCalendar).toHaveBeenCalledOnce();
    });

    it('mounts the calendar on the page Turbo renders next', async () => {
      const restored = addCalendar();

      document.dispatchEvent(new Event('turbo:render'));
      await settle();

      expect(onCalendar).toHaveBeenCalledWith(restored);
    });
  });

  describe('when setting up a calendar fails', () => {
    beforeEach(() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      onCalendar.mockImplementation(() => {
        throw new Error('broken');
      });
    });

    it('logs the error, and does not try that calendar again', async () => {
      addCalendar();
      watch();
      document.body.append(document.createElement('p'));
      await settle();

      expect(onCalendar).toHaveBeenCalledOnce();
      expect(console.error).toHaveBeenCalledWith('[contribution-music]', 'Failed to set up a calendar.', expect.any(Error), expect.anything());
    });
  });

  it('still cleans up the other calendars when one cleanup fails', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const first = addCalendar();
    const second = addCalendar();

    onCalendar.mockImplementationOnce(() => () => {
      throw new Error('broken');
    });
    watch();
    stop();

    expect(console.error).toHaveBeenCalledOnce();
    expect(cleanups.get(second)).toHaveBeenCalledOnce();
    expect(cleanups.has(first)).toBe(false);
  });
});
