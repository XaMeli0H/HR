import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Vitest's default is 5 s a test. The heaviest database tests take up to a second on a free
    // computer and several times longer on a busy one, where the default failed a test with
    // nothing wrong in the program. Some backup tests and the scale seeding set their own limit.
    testTimeout: 20_000,
  },
});
