import { readdirSync } from 'node:fs';

// Only these ship in the extension. Everything else in the folder is ignored by `web-ext build`,
// `run` and `lint`, including files that aren't part of the project, so nothing stray can end up
// in the package.
const SHIPPED = new Set(['manifest.json', 'src', 'icons']);

export default {
  ignoreFiles: readdirSync(import.meta.dirname)
    .filter((name) => !SHIPPED.has(name))
    .flatMap((name) => [name, `${name}/**`]),
};
