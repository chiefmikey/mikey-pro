// Detects which package a project imports its test globals from, so
// eslint-plugin-jest can recognise `import { describe } from '<package>'`.
//
// eslint-plugin-jest (parseJestFnCall.js) only treats an IMPORTED identifier
// as a jest function when its import source equals the single
// `settings.jest.globalPackage` string. Un-imported globals always count. A
// hardcoded value is therefore wrong for one stack either way: Jest repos
// import from '@jest/globals', Vitest repos from 'vitest', and the mismatch
// makes `jest/require-hook` flag every top-level describe/hook.

/* eslint-disable security/detect-non-literal-fs-filename -- the paths are derived from the directory being linted, by design */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The eslint-plugin-jest default, used when nothing conclusive is declared.
export const DEFAULT_JEST_GLOBAL_PACKAGE = '@jest/globals';

const DEPENDENCY_FIELDS = new Set([
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]);

const findPackageJsonPath = (startDirectory) => {
  let current = path.resolve(startDirectory);
  while (!existsSync(path.join(current, 'package.json'))) {
    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
  return path.join(current, 'package.json');
};

const collectDeclaredNames = (packageJson) => {
  const declared = new Set();
  if (packageJson === null || typeof packageJson !== 'object') {
    return declared;
  }
  for (const [field, section] of Object.entries(packageJson)) {
    if (
      DEPENDENCY_FIELDS.has(field) &&
      section !== null &&
      typeof section === 'object'
    ) {
      for (const name of Object.keys(section)) {
        declared.add(name);
      }
    }
  }
  return declared;
};

/**
 * Pick the `settings.jest.globalPackage` value for the project at `startDirectory`.
 *
 * Reads the nearest package.json (walking up) across dependencies,
 * devDependencies, peerDependencies and optionalDependencies. Precedence:
 * '@jest/globals' declared -> '@jest/globals'; else 'vitest' declared ->
 * 'vitest'; else 'jest' declared -> '@jest/globals'; else the plugin default
 * ('@jest/globals'). Never throws: a missing, unreadable or malformed
 * package.json falls back to the default.
 * @param {string} [startDirectory] Directory to start the upward search from
 * @returns {string} The globalPackage value
 */
export const detectJestGlobalPackage = (startDirectory = process.cwd()) => {
  try {
    const packageJsonPath = findPackageJsonPath(startDirectory);
    if (packageJsonPath === null) {
      return DEFAULT_JEST_GLOBAL_PACKAGE;
    }
    const declared = collectDeclaredNames(
      JSON.parse(readFileSync(packageJsonPath, 'utf8')),
    );
    if (declared.has('@jest/globals')) {
      return '@jest/globals';
    }
    if (declared.has('vitest')) {
      return 'vitest';
    }
    // 'jest' alone (or nothing declared) -> '@jest/globals', the plugin default
    return DEFAULT_JEST_GLOBAL_PACKAGE;
  } catch {
    return DEFAULT_JEST_GLOBAL_PACKAGE;
  }
};
