/// <reference types="vitest" />
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';
// @ts-expect-error Local ESM plugin is intentionally authored in JavaScript.
import widgetScope from './scripts/postcss-widget-scope.mjs';
// @ts-expect-error Local ESM plugin is intentionally authored in JavaScript.
import bucketSelectors from './scripts/postcss-bucket-selectors.mjs';

export default defineConfig({
  plugins: [react()],
  css: { postcss: { plugins: [widgetScope(), bucketSelectors()] } },
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'ui-vendor': ['motion', '@phosphor-icons/react'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5195,
    // The data is the API's (server/index.mjs, `npm run api`); `npm run dev` starts both.
    proxy: { '/api': `http://127.0.0.1:${process.env.PORT || 8787}` },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    include: ['tests/**/*.{test,spec}.{ts,tsx}'],
    environmentOptions: { jsdom: { url: 'http://localhost/' } },
    setupFiles: './tests/setupTests.ts',
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
