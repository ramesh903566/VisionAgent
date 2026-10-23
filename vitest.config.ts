import { defineConfig } from 'vitest/config';
import { resolve } from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, './extension'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['tests/extension/**/*.test.ts'],
  },
});
