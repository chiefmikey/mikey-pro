#!/usr/bin/env node
/**
 * Comprehensive validation script that verifies all aspects of the project
 * Run with: node tests/validate-all.js
 */
import { existsSync, readFileSync } from 'node:fs';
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

// 2. ESLint functionality
async function validateLinting() {
  console.log('\n=== ESLint Functionality ===');
  const configPath = path.join(rootDir, 'eslint.config.js');

  await test('ESLint lints JavaScript', async () => {
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });
    const results = await eslint.lintFiles([
      path.join(testFilesDir, 'test.js'),
    ]);
    if (results.length === 0) {
      throw new Error('No results returned');
    }
    const fatalErrors = results[0].messages.filter((m) => m.fatal);
    if (fatalErrors.length > 0) {
      throw new Error(`Fatal errors: ${fatalErrors.length}`);
    }
  });

  await test('ESLint lints TypeScript', async () => {
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });
    const results = await eslint.lintFiles([
      path.join(testFilesDir, 'test.ts'),
    ]);
    if (results.length === 0) {
      throw new Error('No results returned');
    }
    const fatalErrors = results[0].messages.filter((m) => m.fatal);
    if (fatalErrors.length > 0) {
      throw new Error(`Fatal errors: ${fatalErrors.length}`);
    }
  });
}

// 3. Prettier functionality
async function validateFormatting() {
  console.log('\n=== Prettier Functionality ===');
  const { default: prettierConfig } =
    await import('@mikey-pro/prettier-config');

  await test('Prettier formats JavaScript', async () => {
    const content = readFileSync(path.join(testFilesDir, 'test.js'), 'utf8');
    const formatted = await format(content, {
      ...prettierConfig,
      parser: 'babel',
    });
    if (!formatted || typeof formatted !== 'string') {
      throw new Error('Formatting failed');
    }
  });

  await test('Prettier formats TypeScript', async () => {
    const content = readFileSync(path.join(testFilesDir, 'test.ts'), 'utf8');
    const formatted = await format(content, {
      ...prettierConfig,
      parser: 'typescript',
    });
    if (!formatted || typeof formatted !== 'string') {
      throw new Error('Formatting failed');
    }
  });
}

// 4 and 5. Test files and test suite files exist
async function validateFilesExist() {
  console.log('\n=== Test Files ===');
  const requiredTestFiles = [
    'test.js',
    'test.ts',
    'test-react.jsx',
    'test-vue.vue',
    'test-svelte.svelte',
    'test-angular.ts',
    'test.json',
    'test.yaml',
    'test.md',
    'test.html',
    'test.toml',
    'test.css',
    'test.scss',
  ];

  for (const file of requiredTestFiles) {
    await test(`Test file exists: ${file}`, () => {
      if (!existsSync(path.join(testFilesDir, file))) {
        throw new Error(`Missing: ${file}`);
      }
    });
  }

  // 5. Test Suite Files
  console.log('\n=== Test Suite Files ===');
  const requiredTestSuites = [
    'configs.test.js',
    'linting.test.js',
    'formatting.test.js',
    'integration.test.js',
    'file-types.test.js',
    'rules.test.js',
  ];

  for (const file of requiredTestSuites) {
    await test(`Test suite exists: ${file}`, () => {
      if (!existsSync(path.join(__dirname, file))) {
        throw new Error(`Missing: ${file}`);
      }
    });
  }
}

async function validateAll() {
  console.log('Running comprehensive validation...\n');

  console.log('=== Configuration Loading ===');
  await testConfigLoading('loads', 'Invalid config format');
  await validateLinting();
  await validateFormatting();
  await validateFilesExist();

  // Summary
  console.log(`\n${passed} passed, ${failed} failed`);

  if (failed > 0) {
    console.log('\nFailures:');
    for (const { error, name } of failures) {
      console.log(`  - ${name}: ${error}`);
    }
    process.exit(1);
  } else {
    console.log('\n✅ All validations passed!');
    console.log('\n🎉 Project is ready for production!');
    process.exit(0);
  }
}

try {
  await validateAll();
} catch (error) {
  console.error('Validation error:', error);
  process.exit(1);
}
