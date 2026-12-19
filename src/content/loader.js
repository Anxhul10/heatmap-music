// MV3 content scripts can't be ES modules, so this classic script imports the real entry point.
// Everything under src/ is listed in web_accessible_resources, which is what lets import() load it.
//
// The URL has to come from runtime.getURL: a relative import('./main.js') does not resolve against
// the extension in Firefox content scripts (checked in Firefox 161), so nothing would start.
// `web-ext lint` warns about the non-literal import (UNSAFE_VAR_ASSIGNMENT); the path is a
// constant inside the extension, so the warning doesn't apply.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;

  import(api.runtime.getURL('src/content/main.js'))
    .then(({ start }) => start())
    .catch((error) => console.error('[contribution-music] Failed to start.', error));
})();
