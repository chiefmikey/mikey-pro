// Modern Svelte ESLint configuration for Mikey Pro
import svelte from 'eslint-plugin-svelte';
import {
  baseConfig,
  globalPlugins,
  toolOutputIgnores,
} from 'mikey-pro/eslint/base-config.js';
import { baseOverrides } from 'mikey-pro/eslint/overrides.js';
import { typescriptScriptParser } from 'mikey-pro/eslint/typescriptParser.js';
import svelteParser from 'svelte-eslint-parser';

// Extract rules from the flat config array (recommended is an array, not a legacy object)
const svelteRecommendedRules = Object.assign(
  {},
  ...svelte.configs['flat/recommended'].map((item) => item.rules),
);

// Svelte-specific configuration
const svelteConfig = {
  files: ['**/*.svelte'],
  languageOptions: {
    parser: svelteParser,
    parserOptions: {
      ecmaFeatures: {
        jsx: true,
      },
      ecmaVersion: 'latest',
      // The script block of a `lang="ts"` component; plain ones keep the
      // default parser
      parser: {
        ts: typescriptScriptParser,
        typescript: typescriptScriptParser,
      },
      sourceType: 'module',
    },
  },
  plugins: {
    svelte,
  },
  rules: {
    ...svelteRecommendedRules,
  },
  settings: {
    'import-x/resolver': {
      typescript: {
        alwaysTryTypes: true,
      },
    },
  },
};

// Export the complete Svelte configuration
export default [
  // Global ignores
  {
    ignores: [
      '**/dist/**/*',
      '**/vendor/**/*',
      '**/node_modules/**/*',
      '**/coverage/**/*',
      '**/.next/**/*',
      '**/.nuxt/**/*',
      '**/.output/**/*',
      '**/.vite/**/*',
      '**/build/**/*',
      '**/out/**/*',
      ...toolOutputIgnores,
      '*.properties',
      '*.cclibs',
      '*.svg',
      '*.png',
      '*.jpg',
      '*.jpeg',
      '*.gif',
      '*.ico',
      '*.webp',
      '*.aco',
      '*.psd',
      '*.ai',
      '*.ase',
      '*.bat',
      '*.cmd',
      'package-lock.json',
      'yarn.lock',
      'pnpm-lock.yaml',
      'LICENSE',
      'CNAME',
      '*.min.js',
      '*.min.css',
    ],
  },

  // Global plugin registration
  globalPlugins,

  // Base configuration
  baseConfig,

  // Svelte-specific configuration
  svelteConfig,

  // File-specific overrides
  ...baseOverrides,
];

// Export individual components for advanced usage
export { baseConfig, globalPlugins } from 'mikey-pro/eslint/base-config.js';
export { baseOverrides } from 'mikey-pro/eslint/overrides.js';
