import { findCalendarSection, findLegend, findScroller } from './github-calendar.js';
import { generateSong } from '../music/music-generator.js';
import { PlayerState, createPlayer } from '../music/player.js';
import { createCalendarVisualizer } from '../visualizer/calendar-visualizer.js';
import { createControls } from '../ui/controls.js';
import { createCellPreview } from './cell-preview.js';
import { log } from '../utils/log.js';

// Puts a player on one calendar: it wires the song, the audio player, the visualizer and the
// controls together, and takes them all down again. It holds no music theory, audio or drawing
// of its own.

export const NO_CONTRIBUTIONS = 'No contributions to play in this calendar';

// Everything this extension adds to the page carries this attribute.
export const MARKER_ATTRIBUTE = 'data-contribution-music';

// GitHub restores pages from snapshots when going back, and its tab navigation snapshots the page
// without any event to clean up first. A snapshot copies our elements without their shadow roots
// or behaviour, so whatever of ours is already in a calendar's section is a dead copy. It's
// removed before the player is added, so a section never shows two.
const removeLeftovers = (section) => {
  section.querySelectorAll(`[${MARKER_ATTRIBUTE}]`).forEach((leftover) => leftover.remove());
};

const prefersReducedMotion = (view) => view?.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

const describeError = (error) =>
  error?.name === 'AudioBlockedError' ? 'Audio is blocked in this tab. Allow it, then press play again.' : 'Could not play audio.';

/**
 * @param {{
 *   table: HTMLElement, calendar: object, cells: Array<Array<HTMLElement|null>>,
 *   engine: object, stylesheetUrl?: string|null,
 *   onActivate?: (player: { stop: () => void }) => void,
 *   timers?: object, ResizeObserverClass?: typeof ResizeObserver,
 * }} options `onActivate` is called when this calendar starts playing, so others can stop.
 * @returns {{ stop: () => void, destroy: () => void }}
 */
export const mountCalendarPlayer = ({
  table,
  calendar,
  cells,
  engine,
  stylesheetUrl = null,
  onActivate = () => {},
  timers,
  ResizeObserverClass,
}) => {
  const song = generateSong(calendar);

  removeLeftovers(findCalendarSection(table));

  const legend = findLegend(table);
  const scroller = findScroller(table);
  const visualizer = createCalendarVisualizer({
    table,
    container: scroller,
    cells,
    weeks: calendar.weeks,
    song,
    ResizeObserverClass,
  });
  let controls = null;
  // Clicking a day plays its note on its own, whether or not the song is playing.
  const preview = createCellPreview({
    table,
    cells,
    song,
    engine,
    reducedMotion: () => prefersReducedMotion(table.ownerDocument.defaultView),
  });

  if (!legend) {
    log.warn('The calendar legend was not found; the player goes above the calendar instead.');
  }

  const player = createPlayer({
    engine,
    ...(timers && { timers }),
    onStep: (step) => visualizer.step(step),
    onProgress: (progress) => {
      visualizer.progress(progress);
      controls.setProgress(progress);
    },
    onStateChange: (state) => {
      if (state === PlayerState.PLAYING) {
        if (visualizer.isRunning) {
          visualizer.resume();
        } else {
          visualizer.start({ reducedMotion: prefersReducedMotion(table.ownerDocument.defaultView) });
        }
      } else if (state === PlayerState.PAUSED) {
        visualizer.pause();
      } else if (state === PlayerState.IDLE) {
        // Stopped early, or failed. At the end of the song, finish() has already run.
        visualizer.stop();
      }

      controls.setState(state);
    },
    onEnd: () => visualizer.finish(),
    onError: (error) => {
      log.error('Playback failed.', error);
      controls.showMessage(describeError(error));
    },
  });

  const handle = { stop: () => player.stop() };

  controls = createControls({
    anchor: legend ?? scroller,
    placement: legend ? 'prepend' : 'before',
    stylesheetUrl,
    durationSeconds: song.durationSeconds,
    volume: engine.volume,
    disabledReason: song.isEmpty ? NO_CONTRIBUTIONS : null,
    onToggle: () => {
      if (player.state === PlayerState.PLAYING) {
        player.pause();
      } else if (player.state === PlayerState.PAUSED) {
        player.resume();
      } else if (player.state === PlayerState.IDLE && !song.isEmpty) {
        onActivate(handle);
        player.play(song).catch((error) => log.error('Could not start playback.', error));
      }
    },
    onStop: () => player.stop(),
    onVolume: (volume) => engine.setVolume(volume),
  });

  return {
    stop: handle.stop,
    destroy: () => {
      player.destroy();
      preview.destroy();
      visualizer.destroy();
      controls.destroy();
    },
    // For tests and diagnostics.
    get state() {
      return player.state;
    },
    song,
    playDay: preview.playDay,
  };
};
