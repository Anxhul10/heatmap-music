// Loads the extension into a real, headless Firefox over WebDriver BiDi, opens live GitHub
// profiles, and prints what the content script logged about each calendar, next to what the page
// itself says, so extraction can be checked against GitHub as it is today.
//
//   node scripts/check-live.mjs [username ...]
//
// Needs Firefox 138 or later on PATH (or FIREFOX=/path/to/firefox).
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const EXTENSION_DIR = resolve(import.meta.dirname, '..');
const USERS = process.argv.slice(2).length ? process.argv.slice(2) : ['torvalds', 'octocat'];
const LOG_PREFIX = '[contribution-music]';
const SETTLE_MS = 8000;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const startFirefox = async () => {
  const profile = await mkdtemp(join(tmpdir(), 'contribution-music-'));
  const firefox = spawn(
    process.env.FIREFOX ?? 'firefox',
    ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port=0', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const url = await new Promise((done, fail) => {
    let output = '';

    firefox.stderr.on('data', (chunk) => {
      output += chunk;
      const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(output);

      if (match) {
        done(match[1]);
      }
    });
    firefox.on('exit', (code) => fail(new Error(`Firefox exited with ${code}:\n${output}`)));
  });

  return { firefox, profile, url };
};

const connect = async (url) => {
  const socket = new WebSocket(`${url}/session`);
  const pending = new Map();
  const listeners = new Set();
  let nextId = 1;

  await new Promise((done, fail) => {
    socket.addEventListener('open', done, { once: true });
    socket.addEventListener('error', fail, { once: true });
  });
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);

    if (message.id && pending.has(message.id)) {
      const { done, fail } = pending.get(message.id);

      pending.delete(message.id);

      if (message.type === 'error') {
        fail(new Error(`${message.error}: ${message.message}`));
      } else {
        done(message.result);
      }
    } else if (message.type === 'event') {
      listeners.forEach((listener) => listener(message));
    }
  });

  const send = (method, params = {}) =>
    new Promise((done, fail) => {
      const id = nextId;

      nextId += 1;
      pending.set(id, { done, fail });
      socket.send(JSON.stringify({ id, method, params }));
    });

  return { send, onEvent: (listener) => listeners.add(listener), close: () => socket.close() };
};

// What GitHub's page itself shows, to compare with what the extension read.
const PAGE_FACTS = `(() => {
  const heading = document.querySelector('#js-contribution-activity-description');
  const days = document.querySelectorAll('table.ContributionCalendar-grid td[data-date]');
  return JSON.stringify({
    heading: heading ? heading.textContent.trim().replace(/\\s+/g, ' ') : null,
    days: days.length,
    from: days.length ? [...days].map((d) => d.dataset.date).sort()[0] : null,
    to: days.length ? [...days].map((d) => d.dataset.date).sort().at(-1) : null,
  });
})()`;

const main = async () => {
  const { firefox, profile, url } = await startFirefox();
  let bidi;

  try {
    bidi = await connect(url);
    await bidi.send('session.new', { capabilities: {} });
    await bidi.send('webExtension.install', { extensionData: { type: 'path', path: EXTENSION_DIR } });
    await bidi.send('session.subscribe', { events: ['log.entryAdded'] });

    const logs = [];

    bidi.onEvent(({ method, params }) => {
      if (method === 'log.entryAdded' && String(params.text).includes(LOG_PREFIX)) {
        logs.push(params);
      }
    });

    const { contexts } = await bidi.send('browsingContext.getTree');
    const context = contexts[0].context;
    const evaluate = async (expression) => {
      const { result } = await bidi.send('script.evaluate', {
        expression,
        target: { context },
        awaitPromise: true,
      });

      return result.value;
    };

    const report = (label) => {
      console.log(`\n=== ${label}`);
      logs.splice(0).forEach(({ level, text, args }) => {
        const detail = args?.find((arg) => arg.type === 'object');
        console.log(`  [${level}] ${text}`);
        if (detail) {
          console.log(`    ${JSON.stringify(Object.fromEntries(detail.value.map(([k, v]) => [k, v.value])))}`);
        }
      });
    };

    for (const user of USERS) {
      await bidi.send('browsingContext.navigate', { context, url: `https://github.com/${user}`, wait: 'complete' });
      await sleep(SETTLE_MS);
      report(`github.com/${user}`);
      console.log(`  page: ${await evaluate(PAGE_FACTS)}`);
    }

    // Switching years swaps the calendar in place, without a page load.
    const year = await evaluate(`(() => {
      window.__noReload = true;
      const link = [...document.querySelectorAll('a.js-year-link')][1];
      link?.click();
      return link ? link.textContent.trim() : null;
    })()`);

    if (year) {
      await sleep(SETTLE_MS);
      report(`switched to ${year} on github.com/${USERS.at(-1)}`);
      console.log(`  page reloaded: ${!(await evaluate('window.__noReload === true'))}`);
      console.log(`  page: ${await evaluate(PAGE_FACTS)}`);
    }
  } finally {
    bidi?.close();
    firefox.kill();
    await sleep(500);
    await rm(profile, { recursive: true, force: true });
  }
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
