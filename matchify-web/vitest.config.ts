import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  // Shrink simulated network latency in tests only.
  define: { 'import.meta.env.VITE_MOCK_DELAY_SCALE': JSON.stringify('0.1') },
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    testTimeout: 20000,
    // Tests run in demo mode whatever the developer's .env.local says (live tests switch modules on with vi.stubEnv).
    env: { VITE_LIVE_MODULES: '', VITE_API_BASE_URL: '/api' },
  },
});
