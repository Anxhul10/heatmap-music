// Only manifest.json and src/ ship in the extension.
export default {
  ignoreFiles: [
    'docs',
    'scripts',
    'tests',
    'node_modules',
    'package.json',
    'package-lock.json',
    'vitest.config.js',
    'web-ext-config.mjs',
    'web-ext-artifacts',
    'README.md',
    'LICENSE',
  ],
};
