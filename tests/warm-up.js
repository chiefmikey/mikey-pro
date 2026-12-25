/**
 * The first lint in a test file loads every plugin and, for TypeScript, a
 * program. On a busy machine that alone outlasts a test's limit, so it is done
 * once in a hook with a limit of its own.
 */
import { randomBytes } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ESLint } from 'eslint';
import { beforeAll } from 'vitest';

const rootDir = path.join(import.meta.dirname, '..');
const LOAD_TIMEOUT = 240_000;

export const CORE = 'configs/eslint-config/index.js';
export const ROOT = 'eslint.config.js';
export const ANGULAR = 'configs/eslint-config-angular/index.js';
export const REACT = 'configs/eslint-config-react/index.js';
export const SVELTE = 'configs/eslint-config-svelte/index.js';
export const VUE = 'configs/eslint-config-vue/index.js';
export const EVERY_CONFIG = [ROOT, CORE, ANGULAR, REACT, SVELTE, VUE];

const load = async (configs) => {
  // On disk under the project root, where tsconfig.json includes it.
  const filePath = path.join(
    rootDir,
    `warm-up-${randomBytes(6).toString('hex')}.ts`,
  );
  writeFileSync(filePath, 'export const warm = 1;\n', 'utf8');
  try {
    for (const config of configs) {
      const configFile = path.join(rootDir, config);
      await import(pathToFileURL(configFile).href);
      const eslint = new ESLint({
        cwd: rootDir,
        overrideConfigFile: configFile,
      });
      await eslint.lintFiles([filePath]);
    }
  } finally {
    rmSync(filePath, { force: true });
  }
};

export const warmUp = (...configs) => {
  beforeAll(() => load(configs), LOAD_TIMEOUT);
};
