// Saves a GitHub contribution calendar as a test fixture, so the adapter is tested against real
// markup. Tracking attributes are dropped and the username is replaced.
//
//   node scripts/capture-fixture.mjs <username> <output.html> [from YYYY-MM-DD] [to YYYY-MM-DD]
import { writeFile } from 'node:fs/promises';

const [username, output, from, to] = process.argv.slice(2);

if (!username || !output) {
  console.error('Usage: node scripts/capture-fixture.mjs <username> <output.html> [from] [to]');
  process.exit(1);
}

const url = new URL(`https://github.com/users/${encodeURIComponent(username)}/contributions`);

if (from && to) {
  url.searchParams.set('from', from);
  url.searchParams.set('to', to);
}

const response = await fetch(url, { headers: { Accept: 'text/html' } });

if (!response.ok) {
  console.error(`GitHub answered ${response.status} for ${url}`);
  process.exit(1);
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const html = (await response.text())
  .replace(/\s+data-hydro-[\w-]+="[^"]*"/g, '')
  .replace(new RegExp(escapeRegExp(username), 'gi'), 'octocat')
  .replace(/\n\s*\n+/g, '\n');

await writeFile(output, `<!-- Captured from ${url.pathname.replace(/users\/[^/]+/, 'users/octocat')}${url.search} on ${new Date().toISOString().slice(0, 10)} -->\n${html}`);
console.log(`Saved ${output}`);
