import { existsSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

import mikeyProConfig from '../configs/eslint-config/index.js';
import { EVERY_CONFIG, warmUp } from './warm-up.js';

warmUp(...EVERY_CONFIG);

const __dirname = import.meta.dirname;
const rootDir = path.join(__dirname, '..');
const testFilesDir = path.join(rootDir, 'test-files');

const lint = async (fileName, text) => {
  const eslint = new ESLint({
    cwd: rootDir,
    overrideConfig: mikeyProConfig,
    overrideConfigFile: true,
  });
  const [result] = await eslint.lintText(text, {
    filePath: path.join(rootDir, 'sample', fileName),
  });
  return result.messages.map((message) => message.ruleId);
};

/**
 * Lints a clean and a messy sample of each file type through the SHIPPED
 * config. The earlier version of these tests linted test-files/ through this
 * repo's own eslint.config.js, which ignores that folder, so they passed while
 * every stylesheet in every consumer project failed with a fatal parsing error
 * (fixed after 10.3.20). TypeScript needs a tsconfig: consumer-simulation.test.js.
 */
describe('File Type Support', () => {
  const cleanHtml = [
    '<!doctype html>',
    '<html lang="en">',
    '  <head>',
    '    <title>x</title>',
    '  </head>',
    '  <body></body>',
    '</html>',
    '',
  ].join('\n');

  it.each([
    ['sample.js', 'export const a = 1;\n'],
    ['package.json', '{\n  "name": "a"\n}\n'],
    ['sample.jsonc', '{ "a": 1 }\n'],
    ['sample.json5', '{ a: 1 }\n'],
    ['sample.yaml', 'a: 1\n'],
    ['sample.toml', 'a = 1\n'],
    ['sample.md', '# Title\n\nText\n'],
    ['sample.html', cleanHtml],
    ['sample.css', ':root {\n  --primary: #6366f1;\n}\n'],
    ['sample.scss', '$gap: 1px;\n\n.a {\n  margin: $gap;\n}\n'],
    ['sample.less', '@gap: 1px;\n\n.a {\n  margin: @gap;\n}\n'],
  ])('reports nothing on a clean %s', async (fileName, text) => {
    await expect(lint(fileName, text)).resolves.toStrictEqual([]);
  });

  it.each([
    ['sample.css', 'a {color:red}\n'],
    ['sample.scss', '$gap:    1px;\n'],
    ['sample.less', '@gap:    1px;\n'],
  ])('reports bad formatting in %s', async (fileName, text) => {
    await expect(lint(fileName, text)).resolves.toStrictEqual([
      'prettier/prettier',
    ]);
  });

  it('formats a stylesheet with --fix, Windows line endings included', async () => {
    const eslint = new ESLint({
      cwd: rootDir,
      fix: true,
      overrideConfig: mikeyProConfig,
      overrideConfigFile: true,
    });
    const [result] = await eslint.lintText('a {\r\n  color:red\r\n}\r\n', {
      filePath: path.join(rootDir, 'sample', 'sample.css'),
    });

    expect(result.output).toBe('a {\n  color: red;\n}\n');
    expect(result.messages).toStrictEqual([]);
  });
});

describe('Framework File Types', () => {
  describe('React JSX Files', () => {
    it('should lint .jsx files with React config', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-react',
        'index.js',
      );

      // Skip if config file doesn't exist
      if (!existsSync(configPath)) {
        console.log('Skipping React JSX linting test when config file missing');
        return;
      }

      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test-react.jsx');
      const results = await eslint.lintFiles([testFile]);

      expect(results.length).toBeGreaterThan(0);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);
    });
  });

  describe('Vue Files', () => {
    it('should lint .vue files with Vue config', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-vue',
        'index.js',
      );

      // Skip if config file doesn't exist
      if (!existsSync(configPath)) {
        console.log('Skipping Vue linting test when config file missing');
        return;
      }

      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test-vue.vue');
      const results = await eslint.lintFiles([testFile]);

      expect(results.length).toBeGreaterThan(0);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);
    });
  });

  describe('Svelte Files', () => {
    it('should lint .svelte files with Svelte config', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-svelte',
        'index.js',
      );

      // Skip if config file doesn't exist
      if (!existsSync(configPath)) {
        console.log('Skipping Svelte linting test when config file missing');
        return;
      }

      const eslint = new ESLint({
        overrideConfigFile: configPath,
      });
      const testFile = path.join(testFilesDir, 'test-svelte.svelte');
      const results = await eslint.lintFiles([testFile]);

      expect(results.length).toBeGreaterThan(0);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);

      expect(fatalErrors.length).toBe(0);
    });
  });

  describe('Angular TypeScript Files', () => {
    it('should lint Angular .ts files with Angular config', async () => {
      const configPath = path.join(
        rootDir,
        'configs',
        'eslint-config-angular',
        'index.js',
      );

      // Skip if config file doesn't exist
      if (!existsSync(configPath)) {
        console.log('Skipping Angular linting test when config file missing');
        return;
      }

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
});
