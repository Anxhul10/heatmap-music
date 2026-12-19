// Console output, prefixed so it's easy to find among GitHub's own messages.
const PREFIX = '[contribution-music]';

export const log = {
  debug: (...args) => console.debug(PREFIX, ...args),
  warn: (...args) => console.warn(PREFIX, ...args),
  error: (...args) => console.error(PREFIX, ...args),
};
