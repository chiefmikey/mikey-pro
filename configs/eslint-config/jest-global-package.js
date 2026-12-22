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
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

// The eslint-plugin-jest default, used when nothing conclusive is declared.
export const DEFAULT_JEST_GLOBAL_PACKAGE = '@jest/globals';

const DEPENDENCY_FIELDS = new Set([
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]);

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

const TEST_FRAMEWORK_NAMES = ['@jest/globals', 'vitest', 'jest'];
const PACKAGE_JSON = 'package.json';

const readJson = (filePath) => JSON.parse(readFileSync(filePath, 'utf8'));

// Apply the precedence rules to a set of declared dependency names.
const settingsFor = (declared) => {
  if (declared.has('@jest/globals')) {
    return { declaresJestGlobals: true, globalPackage: '@jest/globals' };
  }
  if (declared.has('vitest')) {
    return { declaresJestGlobals: false, globalPackage: 'vitest' };
  }
  // 'jest' alone (or nothing declared) -> '@jest/globals', the plugin default
  return {
    declaresJestGlobals: false,
    globalPackage: DEFAULT_JEST_GLOBAL_PACKAGE,
  };
};

const declaresTestFramework = (declared) =>
  TEST_FRAMEWORK_NAMES.some((name) => declared.has(name));

const hasPackageJson = (directory) =>
  existsSync(path.join(directory, PACKAGE_JSON));

const isSearchableDirectory = (entry) =>
  entry.isDirectory() &&
  !entry.name.startsWith('.') &&
  entry.name !== 'node_modules';

const childDirectories = (directory) =>
  existsSync(directory)
    ? readdirSync(directory, { withFileTypes: true })
        .filter((entry) => isSearchableDirectory(entry))
        .map((entry) => path.join(directory, entry.name))
    : [];

// Expand one workspace pattern ('apps/*', 'packages/**', 'tools/cli') into the
// directories that contain a package.json. A trailing `*` or `**` matches the
// direct children of its parent (nested workspaces are not walked), which
// covers real-world workspaces entries; negated patterns are ignored.
const expandWorkspacePattern = (root, pattern) => {
  const clean = pattern.replace(/^\.\//u, '').replace(/\/+$/u, '');
  if (clean === '' || clean.startsWith('!')) {
    return [];
  }
  const segments = clean.split('/');
  const last = segments.at(-1);
  if (last === '*' || last === '**') {
    return childDirectories(path.join(root, ...segments.slice(0, -1))).filter(
      (directory) => hasPackageJson(directory),
    );
  }
  const literal = path.join(root, ...segments);
  return hasPackageJson(literal) ? [literal] : [];
};

// `  - 'apps/*'` list items of a pnpm-workspace.yaml (minimal parse).
const pnpmWorkspacePatterns = (root) => {
  const file = path.join(root, 'pnpm-workspace.yaml');
  if (!existsSync(file)) {
    return [];
  }
  return readFileSync(file, 'utf8')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) =>
      line
        .slice(2)
        .split('#')[0]
        .trim()
        .replaceAll(/^['"]|['"]$/gu, ''),
    );
};

const packageJsonWorkspacePatterns = (packageJson) => {
  const field = packageJson?.workspaces;
  if (Array.isArray(field)) {
    return field;
  }
  return Array.isArray(field?.packages) ? field.packages : [];
};

/**
 * Directories (absolute) of the workspace members declared by the package.json
 * in `root` (npm/yarn `workspaces`, pnpm `pnpm-workspace.yaml`). Never throws.
 * @param {string} root Directory holding the root package.json
 * @returns {string[]} Member directories that contain a package.json
 */
export const findWorkspaceMembers = (root) => {
  try {
    const patterns = [
      ...packageJsonWorkspacePatterns(readJson(path.join(root, PACKAGE_JSON))),
      ...pnpmWorkspacePatterns(root),
    ];
    const members = new Set(
      patterns.flatMap((pattern) => expandWorkspacePattern(root, pattern)),
    );
    return [...members];
  } catch {
    return [];
  }
};

const declaredNamesOf = (directory) => {
  try {
    return collectDeclaredNames(readJson(path.join(directory, PACKAGE_JSON)));
  } catch {
    return new Set();
  }
};

// Union of the names declared by every workspace member of `directory`.
const declaredByMembers = (directory) =>
  new Set(
    findWorkspaceMembers(directory).flatMap((member) => [
      ...declaredNamesOf(member),
    ]),
  );

// The declared names that decide the settings for the package.json in
// `directory`: its own, else (workspace root) those of its members, else null.
const decidingNames = (directory) => {
  const own = collectDeclaredNames(
    readJson(path.join(directory, PACKAGE_JSON)),
  );
  if (declaresTestFramework(own)) {
    return own;
  }
  const members = declaredByMembers(directory);
  return declaresTestFramework(members) ? members : null;
};

/**
 * Resolve the jest-globals settings for the file or directory at `startDirectory`.
 *
 * Walks up and uses the nearest package.json that declares a test framework
 * ('@jest/globals', 'vitest' or 'jest') across dependencies, devDependencies,
 * peerDependencies and optionalDependencies; a package.json declaring none
 * (a monorepo root, a bare sub-package) is skipped. A workspace root declaring
 * none consults its members instead, so a root without vitest whose apps/*
 * declare it still resolves to 'vitest'.
 * `globalPackage` precedence: '@jest/globals' declared -> '@jest/globals'; else
 * 'vitest' declared -> 'vitest'; else 'jest' declared -> '@jest/globals'; else
 * the plugin default. `declaresJestGlobals` is true only when '@jest/globals'
 * is explicitly declared; `jest/prefer-importing-jest-globals` hardcodes that
 * package in its autofix, so it must only be on then. Never throws: a missing,
 * unreadable or malformed package.json falls back to the default package and
 * `declaresJestGlobals: false`, and a malformed one stops the walk.
 * @param {string} [startDirectory] Directory to start the upward search from
 * @returns {{ globalPackage: string, declaresJestGlobals: boolean }}
 */
export const detectJestGlobals = (startDirectory = process.cwd()) => {
  try {
    let current = path.resolve(startDirectory);
    let parent = path.dirname(current);
    for (;;) {
      const names = hasPackageJson(current) ? decidingNames(current) : null;
      if (names !== null) {
        return settingsFor(names);
      }
      if (parent === current) {
        break;
      }
      current = parent;
      parent = path.dirname(current);
    }
  } catch {
    // malformed or unreadable package.json: fall through to the default
  }
  return settingsFor(new Set());
};

// `directory` and every parent of it, nearest first.
const selfAndParents = (directory) => {
  const parent = path.dirname(directory);
  return parent === directory
    ? [directory]
    : [directory, ...selfAndParents(parent)];
};

/**
 * Whether the project at `startDirectory` declares any '@testing-library/*'
 * package: in its own package.json, in any parent one, or in a workspace member
 * of either. Never throws; an unreadable package.json answers true, which keeps
 * eslint-plugin-testing-library at its default (report everywhere).
 * @param {string} [startDirectory] Directory to start the upward search from
 * @returns {boolean} False only when nothing in the project declares it
 */
export const declaresTestingLibrary = (startDirectory = process.cwd()) => {
  try {
    return selfAndParents(path.resolve(startDirectory))
      .filter((directory) => hasPackageJson(directory))
      .flatMap((directory) => [
        ...collectDeclaredNames(readJson(path.join(directory, PACKAGE_JSON))),
        ...declaredByMembers(directory),
      ])
      .some((name) => name.startsWith('@testing-library/'));
  } catch {
    return true;
  }
};

/**
 * Workspace members under `root` whose own package.json declares a test
 * framework and resolves differently from the root. The flat config emits one
 * extra test-file override per entry so a vitest app inside a jest monorepo
 * (or the reverse) gets its own rules.
 * @param {string} [root] Project root, defaults to process.cwd()
 * @returns {{ directory: string, relative: string, settings: { globalPackage: string, declaresJestGlobals: boolean } }[]}
 */
export const detectWorkspaceOverrides = (root = process.cwd()) => {
  const rootSettings = detectJestGlobals(root);
  return findWorkspaceMembers(root)
    .map((directory) => ({ declared: declaredNamesOf(directory), directory }))
    .filter(({ declared }) => declaresTestFramework(declared))
    .map(({ declared, directory }) => ({
      directory,
      relative: path.relative(root, directory).split(path.sep).join('/'),
      settings: settingsFor(declared),
    }))
    .filter(
      ({ settings }) =>
        settings.globalPackage !== rootSettings.globalPackage ||
        settings.declaresJestGlobals !== rootSettings.declaresJestGlobals,
    );
};

/**
 * Pick the `settings.jest.globalPackage` value for the project at `startDirectory`.
 * Thin wrapper over {@link detectJestGlobals}; never throws.
 * @param {string} [startDirectory] Directory to start the upward search from
 * @returns {string} The globalPackage value
 */
export const detectJestGlobalPackage = (startDirectory = process.cwd()) =>
  detectJestGlobals(startDirectory).globalPackage;
