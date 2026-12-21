import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset paths, so the page works at /<address>/, at http://<address>/ and at http://antpatrol/.
  base: './',
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1024,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
