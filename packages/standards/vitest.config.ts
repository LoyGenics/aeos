import { defineConfig } from 'vitest/config';

// The CLI tests spawn the real compiler process; two of them take 3.5–4.8 s alone,
// so the 5 s default failed whenever the host was busy. The timeout bounds a hang;
// it is not a performance assertion.
export default defineConfig({
  test: {
    testTimeout: 30_000,
  },
});
