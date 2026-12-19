import { log } from '../utils/log.js';

// GitHub swaps the calendar out without a page load: it arrives lazily in an include-fragment,
// the year links and contribution settings replace it, and Turbo navigates between pages. So this
// watches the page for calendar tables, mounts each one it sees once, and unmounts it once GitHub
// takes it out of the page.
//
// Turbo also snapshots the page before it navigates away, to show the snapshot if the user comes
// back. Everything is unmounted before the snapshot is taken, so it can't capture our UI, and
// nothing is mounted again until Turbo has rendered the next page.

const runCleanup = (cleanup, table) => {
  try {
    cleanup?.();
  } catch (error) {
    log.error('Failed to clean up a calendar.', error, table);
  }
};

/**
 * Calls `onCalendar(table)` once for each element matching `selector` under `root`, as each one
 * appears. Whatever function it returns is called when that element leaves the page, or when the
 * watcher stops.
 *
 * @returns {() => void} Stops watching and cleans up every mounted calendar.
 */
export const watchCalendars = ({ root = document, selector, onCalendar }) => {
  // Each mounted calendar, to its cleanup, or to null when it needed none (or was refused).
  const mounted = new Map();
  let isScheduled = false;
  let isSuspended = false;
  let isStopped = false;

  const unmount = (table) => {
    const cleanup = mounted.get(table);

    mounted.delete(table);
    runCleanup(cleanup, table);
  };

  const mount = (table) => {
    // Recorded first, so a calendar that throws is still not tried again on every mutation.
    mounted.set(table, null);

    try {
      const cleanup = onCalendar(table);

      mounted.set(table, typeof cleanup === 'function' ? cleanup : null);
    } catch (error) {
      log.error('Failed to set up a calendar.', error, table);
    }
  };

  const scan = () => {
    isScheduled = false;

    if (isStopped || isSuspended) {
      return;
    }

    [...mounted.keys()].filter((table) => !table.isConnected).forEach(unmount);
    root.querySelectorAll(selector).forEach((table) => {
      if (!mounted.has(table)) {
        mount(table);
      }
    });
  };

  // Mutations come in bursts, so they are handled together, once the current task is done.
  const schedule = () => {
    if (!isScheduled) {
      isScheduled = true;
      queueMicrotask(scan);
    }
  };

  const suspend = () => {
    isSuspended = true;
    [...mounted.keys()].forEach(unmount);
  };

  const resume = () => {
    isSuspended = false;
    schedule();
  };

  const observer = new MutationObserver(schedule);
  const eventTarget = root.ownerDocument ?? root;
  const listeners = [
    ['turbo:before-cache', suspend],
    ['turbo:render', resume],
    ['turbo:load', resume],
  ];

  observer.observe(root, { childList: true, subtree: true });
  listeners.forEach(([type, listener]) => eventTarget.addEventListener(type, listener));
  scan();

  return () => {
    isStopped = true;
    observer.disconnect();
    listeners.forEach(([type, listener]) => eventTarget.removeEventListener(type, listener));
    [...mounted.keys()].forEach(unmount);
  };
};
