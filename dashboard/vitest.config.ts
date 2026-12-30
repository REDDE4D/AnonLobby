import { configDefaults, defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    exclude: [...configDefaults.exclude, '**/dist-server/**'],
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    css: false,
  },
});
