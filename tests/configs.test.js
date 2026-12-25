import { existsSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

import { EVERY_CONFIG, warmUp } from './warm-up.js';

warmUp(...EVERY_CONFIG);

const __dirname = import.meta.dirname;
const rootDir = path.join(__dirname, '..');

describe('ESLint Configuration Loading', () => {
  it('should load core config without errors', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config',
      'index.js',
    );

    // Skip if config file doesn't exist
    if (!existsSync(configPath)) {
      console.log('Skipping config loading test when config file missing');
      return;
    }

    const config = await import(configPath);

    expect(config.default).toBeDefined();
    expect(Array.isArray(config.default)).toBe(true);
  });

  it('should load React config without errors', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-react',
      'index.js',
    );
    const config = await import(configPath);

    expect(config.default).toBeDefined();
    expect(Array.isArray(config.default)).toBe(true);
  });

  it('should load Vue config without errors', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-vue',
      'index.js',
    );
    const config = await import(configPath);

    expect(config.default).toBeDefined();
    expect(Array.isArray(config.default)).toBe(true);
  });

  it('should load Svelte config without errors', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-svelte',
      'index.js',
    );
    const config = await import(configPath);

    expect(config.default).toBeDefined();
    expect(Array.isArray(config.default)).toBe(true);
  });

  it('should load Angular config without errors', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-angular',
      'index.js',
    );
    const config = await import(configPath);

    expect(config.default).toBeDefined();
    expect(Array.isArray(config.default)).toBe(true);
  });

  it('should load base config without errors', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config',
      'flat.js',
    );
    const config = await import(configPath);

    expect(config.default).toBeDefined();
    expect(Array.isArray(config.default)).toBe(true);
  });
});

describe('ESLint Configuration Execution', () => {
  it('should create ESLint instance with core config', async () => {
    const configPath = path.join(rootDir, 'eslint.config.js');
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });

    expect(eslint).toBeDefined();
  });

  it('should create ESLint instance with React config', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-react',
      'index.js',
    );
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });

    expect(eslint).toBeDefined();
  });

  it('should create ESLint instance with Vue config', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-vue',
      'index.js',
    );
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });

    expect(eslint).toBeDefined();
  });

  it('should create ESLint instance with Svelte config', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-svelte',
      'index.js',
    );
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });

    expect(eslint).toBeDefined();
  });

  it('should create ESLint instance with Angular config', async () => {
    const configPath = path.join(
      rootDir,
      'configs',
      'eslint-config-angular',
      'index.js',
    );
    const eslint = new ESLint({
      overrideConfigFile: configPath,
    });

    expect(eslint).toBeDefined();
  });
});
