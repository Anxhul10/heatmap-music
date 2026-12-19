import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // jsdom, not happy-dom: happy-dom leaves the text of GitHub's in-table <tool-tip> elements
    // behind when it moves them out of the table, which loses every exact count.
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.js'],
    restoreMocks: true,
  },
});
