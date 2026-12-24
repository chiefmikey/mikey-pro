import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      exclude: [
        'node_modules/',
        'tests/',
        'test-files/',
        '**/*.config.js',
        '**/dist/**',
        '**/build/**',
      ],
      provider: 'v8',
      reporter: ['text', 'json', 'html'],
    },
    environment: 'node',
    exclude: ['node_modules', 'dist', 'build'],
    globals: true,
    hookTimeout: 180_000, // 3 minutes for consumer-simulation npm install + cleanup
    include: ['tests/**/*.test.js'],
    testTimeout: 60_000, // 60s for ESLint cold-start under parallel load
  },
});
