import { defineConfig } from 'vitest/config';

// Pipeline, runner and worktree tests build real git worktrees and run whole vertical
// slices (prediction gate, before/after regression checks, QA). On a busy host they
// took 9–19 s each and failed the 5 s default. The timeout bounds a hang; it is not a
// performance assertion — command-level timeouts are asserted inside the tests.
export default defineConfig({
  test: {
    testTimeout: 60_000,
  },
});
