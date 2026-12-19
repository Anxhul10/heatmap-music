import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { start } from '../../src/content/main.js';
import { loadFixture } from '../helpers/calendar-html.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('start', () => {
  let stop;

  beforeEach(() => {
    document.body.innerHTML = '';
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => stop?.());

  it('reads a calendar that loads after the page, as GitHub lazy-loads it', async () => {
    stop = start();
    document.body.innerHTML = loadFixture('last-year.html');
    await settle();

    expect(console.debug).toHaveBeenCalledWith('[contribution-music]', 'Found a contribution calendar.', {
      weeks: 53,
      days: 371,
      activeDays: expect.any(Number),
      from: '2025-12-14',
      to: '2026-12-19',
      counts: 3940,
    });
  });

  it('warns once about a calendar it does not recognize', async () => {
    document.body.innerHTML = '<table class="ContributionCalendar-grid"><tbody><tr><td></td></tr></tbody></table>';
    stop = start();
    document.body.append(document.createElement('p'));
    await settle();

    expect(console.warn).toHaveBeenCalledOnce();
    expect(console.warn.mock.calls[0][1]).toMatch(/unrecognized contribution calendar. Expected 7 weekday rows/);
  });
});
