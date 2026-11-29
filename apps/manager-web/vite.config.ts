import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// The Rails core-api. The browser talks to it same-origin through this proxy so the
// HttpOnly session cookie and CSRF token stay first-party.
// `changeOrigin` stays false on purpose: Rails' forgery protection compares the
// `Origin` header with the request host, so the proxied request must keep the
// browser's Host header.
const apiTarget = process.env.AEOS_CORE_API_URL ?? 'http://localhost:3000';

const proxy = {
  '/api': { target: apiTarget },
  '^/up$': { target: apiTarget },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy,
  },
  preview: {
    port: 4173,
    proxy,
  },
  build: {
    sourcemap: true,
    rolldownOptions: {
      output: {
        // Pages are route-level chunks (src/app/routes.tsx). The framework runtime
        // changes far less often than app code, so it gets its own long-lived chunk.
        codeSplitting: {
          groups: [
            {
              name: 'framework',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler|react-router|@tanstack[\\/]query-core|@tanstack[\\/]react-query)[\\/]/,
            },
          ],
        },
      },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    restoreMocks: true,
    unstubGlobals: true,
    css: {
      modules: { classNameStrategy: 'non-scoped' },
    },
  },
});
