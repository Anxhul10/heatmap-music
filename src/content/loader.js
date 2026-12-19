// MV3 content scripts can't be ES modules, so this classic script imports the real entry point.
// Everything under src/ is listed in web_accessible_resources, which is what lets import() load it.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;

  import(api.runtime.getURL('src/content/main.js'))
    .then(({ start }) => start())
    .catch((error) => console.error('[contribution-music] Failed to start.', error));
})();
