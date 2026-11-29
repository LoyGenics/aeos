import { defineConfig } from 'vitest/config';

// The datasets contain the sandbox repositories' own node:test files and hidden oracles;
// they run only inside sandbox checkouts, never as part of this package's suite.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
  },
});
