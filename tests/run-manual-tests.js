#!/usr/bin/env node
/**
 * Manual test runner that doesn't require vitest to be installed
 * This can be used to verify tests work before vitest is installed
 * Run with: node tests/run-manual-tests.js
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import { format } from 'prettier';

const __dirname = import.meta.dirname;
const rootDir = path.join(__dirname, '..');
const testFilesDir = path.join(rootDir, 'test-files');

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, function_) {
  try {
    await function_();
    console.log(`✅ ${name}`);
    passed++;
  } catch (error) {
    console.log(`❌ ${name}: ${error.message}`);
    failures.push({ error: error.message, name });
    failed++;
  }
}

// 1. Each published config loads as a flat config array
async function testConfigLoading(verb, message) {
  const configs = [
    ['Core', 'eslint-config'],
    ['React', 'eslint-config-react'],
    ['Vue', 'eslint-config-vue'],
    ['Svelte', 'eslint-config-svelte'],
    ['Angular', 'eslint-config-angular'],
  ];

  for (const [label, directory] of configs) {
    await test(`${label} config ${verb}`, async () => {
      const config = await import(
        path.join(rootDir, 'configs', directory, 'index.js')
      );
      if (!config.default || !Array.isArray(config.default)) {
        throw new Error(message);
      }
    });
  }
}

// 2. ESLint can lint files
async function testLinting() {
  await test('ESLint can lint JavaScript files', async () => {
    const configPath = path.join(rootDir, 'eslint.config.js');
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });
    const testFile = path.join(testFilesDir, 'test.js');
    const results = await eslint.lintFiles([testFile]);
    if (results.length === 0) {
      throw new Error('No results returned');
    }
    const fatalErrors = results[0].messages.filter((m) => m.fatal);
    if (fatalErrors.length > 0) {
      throw new Error(`Fatal errors found: ${fatalErrors.length}`);
    }
  });

  await test('ESLint can lint TypeScript files', async () => {
    const configPath = path.join(rootDir, 'eslint.config.js');
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });
    const testFile = path.join(testFilesDir, 'test.ts');
    const results = await eslint.lintFiles([testFile]);
    if (results.length === 0) {
      throw new Error('No results returned');
    }
    const fatalErrors = results[0].messages.filter((m) => m.fatal);
    if (fatalErrors.length > 0) {
      throw new Error(`Fatal errors found: ${fatalErrors.length}`);
    }
  });
}

// 3. Prettier can format files
async function testFormatting() {
  await test('Prettier can format JavaScript', async () => {
    const testFile = path.join(testFilesDir, 'test.js');
    const content = readFileSync(testFile, 'utf8');
    const { default: prettierConfig } =
      await import('@mikey-pro/prettier-config');
    const formatted = await format(content, {
      ...prettierConfig,
      parser: 'babel',
    });
    if (!formatted || typeof formatted !== 'string') {
      throw new Error('Formatting failed');
    }
  });

  await test('Prettier can format TypeScript', async () => {
    const testFile = path.join(testFilesDir, 'test.ts');
    const content = readFileSync(testFile, 'utf8');
    const { default: prettierConfig } =
      await import('@mikey-pro/prettier-config');
    const formatted = await format(content, {
      ...prettierConfig,
      parser: 'typescript',
    });
    if (!formatted || typeof formatted !== 'string') {
      throw new Error('Formatting failed');
    }
  });
}

// 4. Real-world usage simulation (install/run test)
async function testInstalledUsage() {
  console.log('\n=== Install/Run Tests (Real Project Simulation) ===');

  await test('Config works when used as installed package (core)', async () => {
    // Simulate importing config as user would: export { default } from '@mikey-pro/eslint-config'
    const config = await import(
      path.join(rootDir, 'configs', 'eslint-config', 'index.js')
    );
    if (!config.default || !Array.isArray(config.default)) {
      throw new Error('Config is not a valid array');
    }

    // Verify it can be used to lint files
    const eslint = new ESLint({
      overrideConfigFile: path.join(
        rootDir,
        'configs',
        'eslint-config',
        'index.js',
      ),
    });
    const testFile = path.join(testFilesDir, 'test.js');
    const results = await eslint.lintFiles([testFile]);
    if (results.length === 0) {
      throw new Error('No results returned');
    }
    const fatalErrors = results[0].messages.filter((m) => m.fatal);
    if (fatalErrors.length > 0) {
      throw new Error(`Fatal errors found: ${fatalErrors.length}`);
    }
  });

  await test('Config works when used as installed package (React)', async () => {
    const config = await import(
      path.join(rootDir, 'configs', 'eslint-config-react', 'index.js')
    );
    if (!config.default || !Array.isArray(config.default)) {
      throw new Error('Config is not a valid array');
    }

    // Verify it can be used to lint files
    const eslint = new ESLint({
      overrideConfigFile: path.join(
        rootDir,
        'configs',
        'eslint-config-react',
        'index.js',
      ),
    });
    const testFile = path.join(testFilesDir, 'test-react.jsx');
    const results = await eslint.lintFiles([testFile]);
    if (results.length === 0) {
      throw new Error('No results returned');
    }
    const fatalErrors = results[0].messages.filter((m) => m.fatal);
    if (fatalErrors.length > 0) {
      throw new Error(`Fatal errors found: ${fatalErrors.length}`);
    }
  });

  await test('Linting and formatting work together in project scenario', async () => {
    // Simulate a real project: lint then format
    const configPath = path.join(rootDir, 'eslint.config.js');
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });
    const testFile = path.join(testFilesDir, 'test.js');

    // Step 1: Lint
    const lintResults = await eslint.lintFiles([testFile]);
    if (lintResults.length === 0) {
      throw new Error('No lint results');
    }
    const fatalErrors = lintResults[0].messages.filter((m) => m.fatal);
    if (fatalErrors.length > 0) {
      throw new Error(`Fatal lint errors: ${fatalErrors.length}`);
    }

    // Step 2: Format
    const content = readFileSync(testFile, 'utf8');
    const { default: prettierConfig } =
      await import('@mikey-pro/prettier-config');
    const formatted = await format(content, {
      ...prettierConfig,
      parser: 'babel',
    });
    if (!formatted || typeof formatted !== 'string') {
      throw new Error('Formatting failed');
    }

    // Both should work without errors
  });
}

async function runTests() {
  console.log('Running manual tests...\n');

  await testConfigLoading('can be imported', 'Config is not a valid array');
  await testLinting();
  await testFormatting();
  await testInstalledUsage();

  console.log(`\n${passed} passed, ${failed} failed`);

  if (failed > 0) {
    console.log('\nFailures:');
    for (const { error, name } of failures) {
      console.log(`  - ${name}: ${error}`);
    }
    process.exit(1);
  } else {
    console.log('\n✅ All manual tests passed!');
    process.exit(0);
  }
}

try {
  await runTests();
} catch (error) {
  console.error('Test runner error:', error);
  process.exit(1);
}
