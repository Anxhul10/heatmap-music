// The only module that touches the WebExtension API, so supporting another browser means
// changing only this file (Chrome exposes the same call as chrome.runtime.getURL).
const api = globalThis.browser ?? globalThis.chrome;

/** The URL of a file packaged with the extension, or null outside an extension (tests). */
export const extensionUrl = (path) => api?.runtime?.getURL(path) ?? null;
