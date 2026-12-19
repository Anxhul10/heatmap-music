// Sets the add-on ID in manifest.json. The ID in the repository is a placeholder; addons.mozilla.org
// needs a permanent one, in email form ("name@domain") or a {GUID}, before the first submission.
//
//   node scripts/set-addon-id.mjs <id>
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const [id] = process.argv.slice(2);
const VALID = /^([a-zA-Z0-9-._]*@[a-zA-Z0-9-._]+|\{[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\})$/;

if (!id || !VALID.test(id)) {
  console.error('Usage: node scripts/set-addon-id.mjs <name@domain | {GUID}>');
  process.exit(1);
}

const path = resolve(import.meta.dirname, '../manifest.json');
const manifest = JSON.parse(await readFile(path, 'utf8'));

manifest.browser_specific_settings.gecko.id = id;
await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Add-on ID set to ${id}`);
