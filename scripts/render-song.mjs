// Renders a calendar's song to a WAV file with Firefox's own Web Audio (an OfflineAudioContext in
// headless Firefox), and reports its peak and loudness, to hear and check the synth without a page.
//
//   node scripts/render-song.mjs <calendar.html> <output.wav>
//
// <calendar.html> is a saved calendar, such as tests/fixtures/last-year.html.
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { readCalendar } from '../src/content/github-calendar.js';
import { generateSong } from '../src/music/music-generator.js';

const [input, output] = process.argv.slice(2);

if (!input || !output) {
  console.error('Usage: node scripts/render-song.mjs <calendar.html> <output.wav>');
  process.exit(1);
}

const SAMPLE_RATE = 22050;
const { document } = new JSDOM(await readFile(input, 'utf8')).window;
const result = readCalendar(document.querySelector('table.ContributionCalendar-grid'));

if (!result.ok) {
  console.error(`Not a calendar: ${result.reason}`);
  process.exit(1);
}

const song = generateSong(result.calendar);
// The engine as the browser runs it, minus its module syntax.
const engineSource = (await readFile(resolve(import.meta.dirname, '../src/music/audio-engine.js'), 'utf8')).replace(
  /^export /gm,
  '',
);

// Runs in the page: schedules every note on an OfflineAudioContext, renders it, and returns the
// samples as 16-bit PCM with their peak and loudness. The engine keeps its context private, so
// the subclass records itself when the engine constructs it.
const renderInPage = `(async () => {
  ${engineSource}
  const song = ${JSON.stringify(song)};
  const seconds = song.durationSeconds + 2;
  let made = null;
  class Offline extends OfflineAudioContext {
    constructor() {
      super(1, Math.ceil(${SAMPLE_RATE} * seconds), ${SAMPLE_RATE});
      made = this;
    }
  }
  const engine = createAudioEngine({ AudioContextClass: Offline });
  const session = engine.createSession();
  const secondsPerStep = 1 / song.weeksPerSecond;
  song.notes.forEach((note) => session.playNote({
    frequency: note.frequency, velocity: note.velocity, voice: note.voice,
    startTime: 0.1 + note.step * secondsPerStep, durationSeconds: note.durationSteps * secondsPerStep,
  }));
  const samples = (await made.startRendering()).getChannelData(0);
  let peak = 0, sum = 0, bad = 0;
  for (const sample of samples) {
    if (!Number.isFinite(sample)) bad++;
    else { peak = Math.max(peak, Math.abs(sample)); sum += sample * sample; }
  }
  const pcm = new Int16Array(samples.length);
  samples.forEach((sample, i) => { pcm[i] = Math.max(-1, Math.min(1, sample)) * 32767; });
  const bytes = new Uint8Array(pcm.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return JSON.stringify({ peak, rms: Math.sqrt(sum / samples.length), bad, length: samples.length, pcm: btoa(binary) });
})()`;

const wav = (pcm) => {
  const header = Buffer.alloc(44);

  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);

  return Buffer.concat([header, pcm]);
};

const profile = await mkdtemp(join(tmpdir(), 'contribution-music-render-'));
const firefox = spawn(process.env.FIREFOX ?? 'firefox', ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port=0', 'about:blank'], {
  stdio: ['ignore', 'ignore', 'pipe'],
});

try {
  const url = await new Promise((done, fail) => {
    let text = '';
    firefox.stderr.on('data', (chunk) => {
      text += chunk;
      const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(text);
      if (match) done(match[1]);
    });
    firefox.on('exit', (code) => fail(new Error(`Firefox exited with ${code}`)));
  });
  const socket = new WebSocket(`${url}/session`);
  await new Promise((done) => socket.addEventListener('open', done, { once: true }));
  let id = 0;
  const send = (method, params) =>
    new Promise((done, fail) => {
      const myId = ++id;
      const listener = ({ data }) => {
        const message = JSON.parse(data);
        if (message.id === myId) {
          socket.removeEventListener('message', listener);
          message.type === 'error' ? fail(new Error(message.message)) : done(message.result);
        }
      };
      socket.addEventListener('message', listener);
      socket.send(JSON.stringify({ id: myId, method, params }));
    });

  await send('session.new', { capabilities: {} });
  const { contexts } = await send('browsingContext.getTree', {});
  const { result, exceptionDetails } = await send('script.evaluate', {
    expression: renderInPage,
    target: { context: contexts[0].context },
    awaitPromise: true,
  });

  if (exceptionDetails) {
    throw new Error(exceptionDetails.text);
  }

  const { peak, rms, bad, length, pcm } = JSON.parse(result.value);

  await writeFile(output, wav(Buffer.from(pcm, 'base64')));
  console.log(
    `${song.key} ${song.scale}, ${song.weeksPerSecond} weeks/s, ${song.notes.length} notes, ${(length / SAMPLE_RATE).toFixed(1)} s`,
  );
  console.log(`peak ${peak.toFixed(3)} (${(20 * Math.log10(peak)).toFixed(1)} dBFS), rms ${(20 * Math.log10(rms)).toFixed(1)} dBFS, non-finite samples: ${bad}`);
  console.log(`Saved ${output}`);
  socket.close();
} finally {
  firefox.kill();
  await new Promise((done) => setTimeout(done, 500));
  await rm(profile, { recursive: true, force: true });
}
