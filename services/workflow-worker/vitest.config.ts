import { defineConfig } from 'vitest/config';

// The activity and learning-loop tests run the real vertical slice: git worktrees,
// before/after regression checks, and a prediction receipt that waits for the next
// UTC second. Alone they take 3.5–4.7 s, so the 5 s default made them fail whenever
// the host was busy. The timeout bounds a hang; it is not a performance assertion.
export default defineConfig({
  test: {
    testTimeout: 30_000,
  },
});
