// Modern ESLint 10 configuration for Mikey Pro
// Ultimate coding style guide for excellence
// Uses the local eslint-config for development (CI installs dependencies)
// In production, would use @mikey-pro/eslint-config published package

import mikeyProConfig from './configs/eslint-config/index.js';

// Overrides for this repository only. Nothing here ships to consumers.
export default [
  // Project-specific ignores (test fixtures contain intentionally invalid files)
  { ignores: ['test-files/**/*'] },
  ...mikeyProConfig,
  {
    // Published module names are kebab-case, some test files camelCase
    files: ['**/*.{js,mjs}'],
    rules: {
      'unicorn/filename-case': [
        'error',
        { cases: { camelCase: true, kebabCase: true } },
      ],
    },
  },
  {
    // Each folder under configs/ has its own package.json, but these two files
    // exist to re-export from them by path
    files: ['configs/index.js', 'eslint.config.js'],
    rules: { 'import-x/no-relative-packages': 'off' },
  },
  {
    // npm and the version bump script own the layout of these files
    files: ['**/package.json'],
    rules: { 'prettier/prettier': 'off' },
  },
  {
    // Command-line tools and tests run on a developer's or CI machine, on paths
    // and keys they build themselves
    files: [
      'scripts/**/*.{js,mjs}',
      'tests/**/*.js',
      'theme/*.js',
      'vitest.config.js',
    ],
    rules: {
      // Development tooling: its packages are devDependencies here or in the
      // packages under configs/
      'import-x/no-extraneous-dependencies': 'off',
      // One subprocess, request or fixture at a time is intended
      'no-await-in-loop': 'off',
      // Printing is their output
      'no-console': 'off',
      'security/detect-non-literal-fs-filename': 'off',
      'security/detect-object-injection': 'off',
      'unicorn/prevent-abbreviations': 'off',
    },
  },
  {
    // Tests import the packages they test from their source folders
    files: ['tests/**/*.js'],
    rules: {
      'import-x/no-relative-packages': 'off',
      'import-x/no-relative-parent-imports': 'off',
      // A describe block is a list of cases, and repeated literals are fixtures
      'max-lines': 'off',
      'max-lines-per-function': 'off',
      'sonarjs/no-duplicate-string': 'off',
    },
  },
];
