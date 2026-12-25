import { readFileSync } from 'node:fs';
import path from 'node:path';

import prettierConfigModule from '@mikey-pro/prettier-config';
import { ESLint } from 'eslint';
import { format } from 'prettier';
import { describe, expect, it } from 'vitest';

import { EVERY_CONFIG, warmUp } from './warm-up.js';

warmUp(...EVERY_CONFIG);

const __dirname = import.meta.dirname;
const rootDir = path.join(__dirname, '..');
const testFilesDir = path.join(rootDir, 'test-files');
const prettierConfig = prettierConfigModule.default || prettierConfigModule;

describe('End-to-End Integration Tests', () => {
  describe('JavaScript + TypeScript Workflow', () => {
    it('should lint and format JavaScript files in sequence', async () => {
      const configPath = path.join(rootDir, 'eslint.config.js');
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test.js');

      // Lint
      const lintResults = await eslint.lintFiles([testFile]);

      expect(lintResults.length).toBeGreaterThan(0);

      const fatalErrors = lintResults[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);

      // Format
      const content = readFileSync(testFile, 'utf8');
      const formatted = await format(content, {
        ...prettierConfig,
        parser: 'babel',
      });

      expect(formatted).toBeDefined();
      expect(typeof formatted).toBe('string');
    });

    it('should lint and format TypeScript files in sequence', async () => {
      const configPath = path.join(rootDir, 'eslint.config.js');
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test.ts');

      // Lint
      const lintResults = await eslint.lintFiles([testFile]);

      expect(lintResults.length).toBeGreaterThan(0);

      const fatalErrors = lintResults[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);

      // Format
      const content = readFileSync(testFile, 'utf8');
      const formatted = await format(content, {
        ...prettierConfig,
        parser: 'typescript',
      });

      expect(formatted).toBeDefined();
      expect(typeof formatted).toBe('string');
    });
  });

  describe('Framework-Specific Workflows', () => {
    it('should lint React files without breaking', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-react',
        'index.js',
      );
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test-react.jsx');
      const results = await eslint.lintFiles([testFile]);

      expect(results.length).toBeGreaterThan(0);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);
    });

    it('should lint Vue files without breaking', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-vue',
        'index.js',
      );
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test-vue.vue');
      const results = await eslint.lintFiles([testFile]);

      expect(results.length).toBeGreaterThan(0);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);
    });

    it('should lint Svelte files without breaking', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-svelte',
        'index.js',
      );
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test-svelte.svelte');
      const results = await eslint.lintFiles([testFile]);

      expect(results.length).toBeGreaterThan(0);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);
    });

    it('should lint Angular files without breaking', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-angular',
        'index.js',
      );
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test-angular.ts');
      const results = await eslint.lintFiles([testFile]);

      expect(results.length).toBeGreaterThan(0);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);
    });
  });

  describe('Multiple File Types Workflow', () => {
    it('should handle multiple file types in one linting session', async () => {
      const configPath = path.join(rootDir, 'eslint.config.js');
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFiles = [
        path.join(testFilesDir, 'test.js'),
        path.join(testFilesDir, 'test.ts'),
        path.join(testFilesDir, 'test.json'),
        path.join(testFilesDir, 'test.yaml'),
        path.join(testFilesDir, 'test.md'),
      ];
      const results = await eslint.lintFiles(testFiles);

      expect(results.length).toBe(testFiles.length);

      for (const result of results) {
        const fatalErrors = result.messages.filter((m) => m.fatal);

        expect(fatalErrors.length).toBe(0);
      }
    });
  });

  describe('Error Handling', () => {
    it('should handle invalid file paths gracefully', async () => {
      const configPath = path.join(rootDir, 'eslint.config.js');
      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const invalidFile = path.join(testFilesDir, 'nonexistent.js');

      // ESLint throws an error for invalid file paths, which is expected behavior
      await expect(eslint.lintFiles([invalidFile])).rejects.toThrow();
    });
  });
});
