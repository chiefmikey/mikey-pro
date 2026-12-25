/**
 * Consumer Simulation Test
 *
 * Simulates a real npm consumer installing @mikey-pro/eslint-config (and the
 * React variant) from the actual packed .tgz artifact — the exact artifact
 * that `npm publish` would upload to the registry.
 *
 * This catches bugs that static analysis and unit tests miss:
 *   - `file:` references in peerDependencies (broken for npm consumers)
 *   - Relative `../eslint-config/` imports (only work in the monorepo)
 *   - tsconfig resolution using import.meta.dirname (resolves to node_modules/)
 *   - Prettier unknown options (silent in API, only warns in CLI)
 *   - Missing runtime dependencies (e.g. `prettier` not bundled with eslint-plugin-prettier)
 *
 * Each test suite:
 *   1. Packs the package into a .tgz via `npm pack`
 *   2. Creates an isolated temp directory simulating a fresh consumer project
 *   3. Installs the .tgz (+ required peer deps) via `npm install`
 *   4. Runs a Node.js child process to load the config and verify no import errors
 *   5. Runs ESLint via subprocess to verify rules fire
 *   6. Cleans up the temp dir and .tgz in afterAll
 *
 * HOW TO READ FAILURES:
 *   - "npm install failed" → broken dep chain (file: refs, bad semver, etc.)
 *   - "Node script failed" → config can't be imported (bad relative imports,
 *     tsconfig path issues, etc.)
 *   - "ESLint timed out" → a plugin is hanging (missing peer dep like prettier,
 *     network call, or blocking I/O in a worker thread)
 *   - "ESLint fatal error" → config crash at lint time (broken rule config, etc.)
 *   - "no-var messages empty" → rules aren't loading/executing
 */

import { execFileSync, execSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statfsSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const rootDir = path.join(import.meta.dirname, '..');
const baseConfigDir = path.join(rootDir, 'configs', 'eslint-config');
const reactConfigDir = path.join(rootDir, 'configs', 'eslint-config-react');
const mikeyProConfigDir = path.join(rootDir, 'configs');

// A limit for a hung install, well past the slowest one measured (6 minutes, on
// a machine with a load average in the hundreds). Passed to beforeAll().
const HOOK_TIMEOUT = 900_000;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Run `npm pack` in `pkgDir`, returning the absolute path to the produced .tgz.
 * The .tgz is placed inside `pkgDir` by npm.
 */
function packPackage(pkgDir) {
  execSync('npm pack', { cwd: pkgDir, stdio: 'pipe' });

  const tarballs = readdirSync(pkgDir).filter((f) => f.endsWith('.tgz'));

  if (tarballs.length === 0) {
    throw new Error(`npm pack produced no .tgz in ${pkgDir}`);
  }

  tarballs.sort();
  return path.join(pkgDir, tarballs.at(-1));
}

/**
 * Create an isolated consumer project directory under the OS temp dir.
 */
function createConsumerDir(suffix) {
  const dir = path.join(
    scratchBase(),
    `mikey-pro-consumer-${suffix}-${Date.now()}`,
  );
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Base dir for the consumer installs. Every install writes thousands of
 * node_modules files, so they go on hey's RAM disk when it is mounted with
 * headroom (named dir, never a shared one) and fall back to the OS temp dir
 * (the internal SSD) otherwise. MIKEY_PRO_TEST_SCRATCH=off forces the fallback.
 */
function scratchBase() {
  const ram = process.env.CONFIGS_TEST_RAM_DISK || '/Volumes/HeyRam';
  if (
    process.env.MIKEY_PRO_TEST_SCRATCH === 'off' ||
    !existsSync(path.join(ram, '.hey-ram-scratch'))
  ) {
    return tmpdir();
  }
  try {
    const fs = statfsSync(ram);
    if (fs.bavail * fs.bsize < 2 * 1024 ** 3) {
      return tmpdir();
    }
    const base = path.join(ram, 'mikey-pro-consumer-sim');
    mkdirSync(base, { recursive: true });
    return base;
  } catch {
    return tmpdir();
  }
}

/**
 * Install one or more package specs into `consumerDir` using --legacy-peer-deps.
 * Throws with npm's stderr on failure.
 */
function npmInstall(consumerDir, ...specs) {
  const args = specs.join(' ');
  try {
    execSync(`npm install ${args} --legacy-peer-deps`, {
      cwd: consumerDir,
      stdio: 'pipe',
    });
  } catch (error) {
    const stderr = error.stderr?.toString() ?? '';
    const stdout = error.stdout?.toString() ?? '';
    throw new Error(
      `npm install failed in ${consumerDir}:\nstderr: ${stderr}\nstdout: ${stdout}`,
      { cause: error },
    );
  }
}

/**
 * Verify that the installed config can be imported by running a small Node.js
 * script as a child process.  This avoids Vite/Vitest's module resolver
 * interfering with dynamic imports from outside the project root.
 *
 * Returns the stdout of the script.  Throws if the script exits with non-zero.
 */
function runNodeScript(consumerDir, script, { timeout = 30_000 } = {}) {
  const scriptPath = path.join(consumerDir, '_verify.mjs');
  writeFileSync(scriptPath, script);

  try {
    const output = execFileSync(process.execPath, [scriptPath], {
      cwd: consumerDir,
      stdio: 'pipe',
      timeout,
    });
    return output.toString().trim();
  } catch (error) {
    const stderr = error.stderr?.toString() ?? '';
    const stdout = error.stdout?.toString() ?? '';
    const code =
      error.code === 'ETIMEDOUT' ? 'TIMEOUT' : `exit ${error.status}`;
    throw new Error(
      `Node script failed (${code}):\n--- script ---\n${script}\n--- stderr ---\n${stderr}\n--- stdout ---\n${stdout}`,
      { cause: error },
    );
  } finally {
    try {
      unlinkSync(scriptPath);
    } catch {
      // Best-effort cleanup
    }
  }
}

/**
 * Find the eslint binary in the consumer. It may be hoisted to top-level or
 * nested inside @mikey-pro/eslint-config's own node_modules.
 */
function findESLintBin(consumerDir) {
  const candidates = [
    [],
    ['@mikey-pro', 'eslint-config', 'node_modules'],
    ['mikey-pro', 'node_modules'],
  ].map((nesting) =>
    path.join(
      consumerDir,
      'node_modules',
      ...nesting,
      'eslint',
      'bin',
      'eslint.js',
    ),
  );

  const eslintBin = candidates.find((p) => existsSync(p));

  if (!eslintBin) {
    throw new Error(
      `Could not find eslint binary in consumer node_modules.\nChecked:\n${candidates.join('\n')}`,
    );
  }

  return eslintBin;
}

/**
 * Turn a failed ESLint subprocess into its JSON stdout when the failure only
 * means lint violations were found, and throw for everything else.
 */
function violationOutput(error, filePaths, timeout) {
  const exitCode = error.status ?? 0;
  const stdout = error.stdout?.toString() ?? '';

  if (error.code === 'ETIMEDOUT') {
    throw new Error(
      `ESLint timed out after ${timeout}ms while linting ${filePaths.join(' ')}.\n` +
        `This usually means a plugin is blocking (e.g. 'prettier' not installed, ` +
        `synckit worker hanging, or a network call in a plugin).`,
      { cause: error },
    );
  }

  if (exitCode > 1) {
    const stderr = error.stderr?.toString() ?? '';
    throw new Error(
      `ESLint exited with fatal code ${exitCode}.\nstdout: ${stdout}\nstderr: ${stderr}`,
      { cause: error },
    );
  }

  // exit code 1 = lint violations found (normal) — stdout has JSON
  return stdout;
}

/**
 * Run ESLint from the consumer's node_modules as a subprocess and return the
 * parsed JSON results array.
 *
 * ESLint exits with code 1 when lint violations exist (normal); code >= 2 means
 * a fatal error (config load failure, parse error, etc.).
 */
function runESLintInConsumer(consumerDir, filePath, { timeout = 60_000 } = {}) {
  const filePaths = [filePath].flat();
  const eslintBin = findESLintBin(consumerDir);

  let stdout;
  try {
    stdout = execFileSync(
      process.execPath,
      [eslintBin, '--format', 'json', ...filePaths],
      {
        cwd: consumerDir,
        stdio: 'pipe',
        timeout,
      },
    ).toString();
  } catch (error) {
    stdout = violationOutput(error, filePaths, timeout);
  }

  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`ESLint output was not valid JSON:\n${stdout}`, {
      cause: error,
    });
  }
}

// ---------------------------------------------------------------------------
// Test-file recognition fixtures (import-x/no-extraneous-dependencies)
//
// A consumer's test files import devDependencies (vitest, @testing-library/*).
// The allowlist in base-config.js must let those through for every test-file
// naming convention, while a NON-test file importing the same devDependency
// must still error. tests/test-file-globs.test.js covers the full matrix
// in-repo; these cases prove it survives `npm pack` + a real install.
// ---------------------------------------------------------------------------

const EXTRANEOUS_DEPS_RULE = 'import-x/no-extraneous-dependencies';

// Two devDependency imports -> a non-test file reports exactly two violations.
const PROBE_DEV_DEPENDENCIES = ['@testing-library/react', 'vitest'];
const PROBE_FILE_CONTENT = [
  "import { render } from '@testing-library/react';",
  "import { describe, expect, it } from 'vitest';",
  '',
  'export { describe, expect, it, render };',
  '',
].join('\n');

/**
 * Declare the probe packages as devDependencies of the consumer, backed by
 * empty stub packages in node_modules. Two constraints drive this:
 *   - import-x/no-extraneous-dependencies only classifies an import as
 *     "external" (and so checks it against package.json) when it RESOLVES to a
 *     node_modules path; an unresolvable specifier is silently skipped, which
 *     would make every assertion here pass vacuously.
 *   - Real `npm install`s of vitest + @testing-library/react are slow and need
 *     network, while only their resolvability matters, not their contents.
 * Must run AFTER the real `npm install` (which would otherwise download them).
 */
function installProbeDevDependencies(consumerDir) {
  const packageJsonPath = path.join(consumerDir, 'package.json');
  const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
  packageJson.devDependencies = Object.fromEntries(
    PROBE_DEV_DEPENDENCIES.map((name) => [name, '*']),
  );
  writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2));

  for (const name of PROBE_DEV_DEPENDENCIES) {
    const packageDir = path.join(consumerDir, 'node_modules', name);
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(
      path.join(packageDir, 'package.json'),
      JSON.stringify({ main: 'index.js', name, version: '1.0.0' }),
    );
    writeFileSync(path.join(packageDir, 'index.js'), 'module.exports = {};\n');
  }
}

function writeProbeFiles(consumerDir, relativePaths) {
  for (const relativePath of relativePaths) {
    const filePath = path.join(consumerDir, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(filePath, PROBE_FILE_CONTENT);
  }
}

/**
 * Lint every probe file in a single ESLint run and return a lookup from the
 * consumer-relative path to its messages (matched by path suffix, since the
 * child process reports the realpath of the temp dir).
 */
function lintProbeFiles(consumerDir, relativePaths) {
  const results = runESLintInConsumer(consumerDir, relativePaths, {
    timeout: 120_000,
  });
  return (relativePath) => {
    const result = results.find((r) => r.filePath.endsWith(`/${relativePath}`));
    if (!result) {
      throw new Error(`ESLint returned no result for ${relativePath}`);
    }
    return result.messages;
  };
}

const extraneousDependencyErrors = (messages) =>
  messages.filter((m) => m.ruleId === EXTRANEOUS_DEPS_RULE);
const fatalErrors = (messages) => messages.filter((m) => m.fatal);

// Recognized test files: NO import-x/no-extraneous-dependencies violations.
const JS_TEST_FILES = [
  'widget.test.js',
  'Widget.spec.jsx',
  'widget.test.mjs',
  'widget.spec.cjs',
  '__tests__/helper.js',
  'src/deep/__tests__/fixture.jsx',
  '__mocks__/api.mjs',
  'tests/setup.js',
  'vitest.setup.js',
];
const TS_TEST_FILES = [
  'widget.test.ts',
  'Widget.spec.tsx',
  'widget.test.mts',
  'widget.spec.cts',
  '__tests__/helper.ts',
  'src/deep/__tests__/Fixture.tsx',
  '__mocks__/api.ts',
  'vitest.setup.ts',
];
// Not test files (some are look-alikes): exactly 2 violations each.
const JS_NON_TEST_FILES = [
  'util.js',
  'Component.jsx',
  'util.mjs',
  'util.cjs',
  'latest.js',
  'my__tests__x/helper.js',
];
// React suite: JSX only (the React consumer does not install TypeScript).
const REACT_TEST_FILES = ['App.test.jsx', 'App.spec.jsx', '__tests__/App.jsx'];
const REACT_NON_TEST_FILES = ['AppShell.jsx', 'latest.jsx'];
const TS_NON_TEST_FILES = [
  'util.ts',
  'Component.tsx',
  'contest.ts',
  'tests-util.tsx',
  'spec-helper.ts',
];

// ---------------------------------------------------------------------------
// Base config consumer suite
// ---------------------------------------------------------------------------

describe(
  'Consumer Simulation — @mikey-pro/eslint-config',
  { timeout: 30_000 },
  () => {
    let consumerDir;
    let jsResults;
    let tsResults;
    let tgzPath;

    beforeAll(async () => {
      // 1. Pack the base config
      tgzPath = packPackage(baseConfigDir);

      // 2. Create isolated consumer project
      consumerDir = createConsumerDir('base');

      // 3. Write consumer project files
      writeFileSync(
        path.join(consumerDir, 'package.json'),
        JSON.stringify(
          { name: 'test-consumer', private: true, type: 'module' },
          null,
          2,
        ),
      );

      // eslint.config.js — exactly how a real consumer would write it
      writeFileSync(
        path.join(consumerDir, 'eslint.config.js'),
        `export { default } from '@mikey-pro/eslint-config';\n`,
      );

      // Minimal tsconfig so TypeScript-aware rules can find project config
      writeFileSync(
        path.join(consumerDir, 'tsconfig.json'),
        JSON.stringify(
          {
            compilerOptions: {
              allowSyntheticDefaultImports: true,
              esModuleInterop: true,
              module: 'ESNext',
              moduleResolution: 'node',
              skipLibCheck: true,
              strict: true,
              target: 'ES2022',
            },
            include: ['*.ts'],
          },
          null,
          2,
        ),
      );

      // JS test file — uses `var` so the no-var rule should fire
      writeFileSync(
        path.join(consumerDir, 'test.js'),
        ['var x = 1;', 'export default x;', ''].join('\n'),
      );

      // TS test file — clean enough to parse
      writeFileSync(
        path.join(consumerDir, 'test.ts'),
        [
          'interface Config {',
          '  value: number;',
          '}',
          '',
          'const config: Config = { value: 42 };',
          '',
          'export default config;',
          '',
        ].join('\n'),
      );

      // 4. Install the packed .tgz + typescript + prettier
      //    - typescript: needed by @typescript-eslint parser. Pinned to ~6.0
      //      because typescript-eslint peers typescript "<6.1.0" and refuses
      //      TS 7. Lift the pin once typescript-eslint peers TS 7.
      //    - eslint: peer dep of @mikey-pro/eslint-config
      //    - prettier: peer dep, needed by eslint-plugin-prettier (via synckit worker)
      //      Without prettier installed, the prettier/prettier rule will hang
      //      indefinitely because the synckit worker fails silently.
      npmInstall(
        consumerDir,
        `"${tgzPath}"`,
        'eslint',
        'prettier',
        '"typescript@~6.0"',
      );

      // Linted here: the first run loads every plugin, which on a busy machine
      // takes longer than a test's limit.
      jsResults = runESLintInConsumer(consumerDir, 'test.js', {
        timeout: HOOK_TIMEOUT,
      });
      tsResults = runESLintInConsumer(consumerDir, 'test.ts', {
        timeout: HOOK_TIMEOUT,
      });
    }, HOOK_TIMEOUT);

    afterAll(() => {
      try {
        if (consumerDir) {
          rmSync(consumerDir, { force: true, recursive: true });
        }
      } finally {
        if (tgzPath) {
          try {
            unlinkSync(tgzPath);
          } catch {
            // Best-effort
          }
        }
      }
    });

    it('installs without errors and the package.json is present', () => {
      const req = createRequire(import.meta.url);
      const installedPkgJson = path.join(
        consumerDir,
        'node_modules',
        '@mikey-pro',
        'eslint-config',
        'package.json',
      );
      const pkg = req(installedPkgJson);

      expect(pkg.name).toBe('@mikey-pro/eslint-config');
      expect(pkg.version).toBeDefined();
    });

    it('config module loads without import errors (no file: refs, no bad relative imports)', () => {
      // Run a Node.js script in the consumer dir that imports the installed config.
      // If there are file: deps, broken relative imports, or tsconfig path issues,
      // this will throw and the test fails with a clear error.
      const result = runNodeScript(
        consumerDir,
        `
import config from '@mikey-pro/eslint-config';
if (!Array.isArray(config)) throw new Error('Expected default export to be an array, got: ' + typeof config);
if (config.length === 0) throw new Error('Config array is empty');
console.log(JSON.stringify({ ok: true, entries: config.length }));
`,
        { timeout: 30_000 },
      );

      const parsed = JSON.parse(result);
      expect(parsed.ok).toBe(true);
      expect(parsed.entries).toBeGreaterThan(0);
    });

    it('lints a JS file with no fatal errors and fires no-var rule', () => {
      const results = jsResults;

      expect(results).toHaveLength(1);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);
      expect(
        fatalErrors,
        `Fatal errors: ${JSON.stringify(fatalErrors)}`,
      ).toHaveLength(0);

      // Verify the no-var rule actually fired — proves rules are loaded
      const noVarMessages = results[0].messages.filter(
        (m) => m.ruleId === 'no-var',
      );
      expect(
        noVarMessages,
        'Expected no-var to report on `var x = 1` — no messages means rules are not loading',
      ).not.toHaveLength(0);
    });

    it('lints a TS file with no fatal errors', () => {
      const results = tsResults;

      expect(results).toHaveLength(1);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);
      expect(
        fatalErrors,
        `Fatal errors: ${JSON.stringify(fatalErrors)}`,
      ).toHaveLength(0);
    });
  },
);

// ---------------------------------------------------------------------------
// Unified mikey-pro package consumer suite
// ---------------------------------------------------------------------------

describe(
  'Consumer Simulation — mikey-pro (unified package)',
  { timeout: 30_000 },
  () => {
    let consumerDir;
    let jsResults;
    let tgzPath;

    beforeAll(async () => {
      tgzPath = packPackage(mikeyProConfigDir);
      consumerDir = createConsumerDir('mikey-pro');

      writeFileSync(
        path.join(consumerDir, 'package.json'),
        JSON.stringify(
          { name: 'test-consumer-mikey-pro', private: true, type: 'module' },
          null,
          2,
        ),
      );

      writeFileSync(
        path.join(consumerDir, 'eslint.config.js'),
        `export { default } from 'mikey-pro';\n`,
      );

      writeFileSync(
        path.join(consumerDir, 'tsconfig.json'),
        JSON.stringify(
          {
            compilerOptions: {
              allowSyntheticDefaultImports: true,
              esModuleInterop: true,
              module: 'ESNext',
              moduleResolution: 'node',
              skipLibCheck: true,
              strict: true,
              target: 'ES2022',
            },
            include: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
          },
          null,
          2,
        ),
      );

      writeFileSync(
        path.join(consumerDir, 'test.js'),
        ['var x = 1;', 'export default x;', ''].join('\n'),
      );

      // eslint, prettier, stylelint are peer deps of mikey-pro
      npmInstall(
        consumerDir,
        `"${tgzPath}"`,
        'eslint',
        'prettier',
        'stylelint',
      );

      // Test-file recognition fixtures (stubbed AFTER install, see helper).
      installProbeDevDependencies(consumerDir);
      writeProbeFiles(consumerDir, [
        ...JS_TEST_FILES,
        ...TS_TEST_FILES,
        ...JS_NON_TEST_FILES,
        ...TS_NON_TEST_FILES,
      ]);

      // Linted here: the first run loads every plugin, which on a busy machine
      // takes longer than a test's limit.
      jsResults = runESLintInConsumer(consumerDir, 'test.js', {
        timeout: HOOK_TIMEOUT,
      });
    }, HOOK_TIMEOUT);

    afterAll(() => {
      try {
        if (consumerDir) {
          rmSync(consumerDir, { force: true, recursive: true });
        }
      } finally {
        if (tgzPath) {
          try {
            unlinkSync(tgzPath);
          } catch {
            // Best-effort
          }
        }
      }
    });

    it('installs without errors and the package.json is present', () => {
      const req = createRequire(import.meta.url);
      const installedPkgJson = path.join(
        consumerDir,
        'node_modules',
        'mikey-pro',
        'package.json',
      );
      const pkg = req(installedPkgJson);

      expect(pkg.name).toBe('mikey-pro');
      expect(pkg.version).toBeDefined();
    });

    it('default import loads the ESLint flat config array', () => {
      const result = runNodeScript(
        consumerDir,
        `
import config from 'mikey-pro';
if (!Array.isArray(config)) throw new Error('Expected default export to be an array, got: ' + typeof config);
if (config.length === 0) throw new Error('Config array is empty');
console.log(JSON.stringify({ ok: true, entries: config.length }));
`,
        { timeout: 30_000 },
      );

      const parsed = JSON.parse(result);
      expect(parsed.ok).toBe(true);
      expect(parsed.entries).toBeGreaterThan(0);
    });

    it('subpath imports resolve correctly', () => {
      const result = runNodeScript(
        consumerDir,
        `
import { baseConfig } from 'mikey-pro/eslint/base-config.js';
import { baseOverrides } from 'mikey-pro/eslint/overrides.js';
const prettierConfig = await import('mikey-pro/prettier');
const stylelintConfig = await import('mikey-pro/stylelint');

const checks = {
  baseConfig: typeof baseConfig === 'object' && baseConfig !== null,
  baseOverrides: Array.isArray(baseOverrides),
  prettier: typeof prettierConfig.default === 'object',
  stylelint: typeof stylelintConfig.default === 'object',
};

console.log(JSON.stringify(checks));
`,
        { timeout: 30_000 },
      );

      const checks = JSON.parse(result);
      expect(checks.baseConfig).toBe(true);
      expect(checks.baseOverrides).toBe(true);
      expect(checks.prettier).toBe(true);
      expect(checks.stylelint).toBe(true);
    });

    it('lints a JS file with no fatal errors and fires no-var rule', () => {
      const results = jsResults;

      expect(results).toHaveLength(1);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);
      expect(
        fatalErrors,
        `Fatal errors: ${JSON.stringify(fatalErrors)}`,
      ).toHaveLength(0);

      const noVarMessages = results[0].messages.filter(
        (m) => m.ruleId === 'no-var',
      );
      expect(
        noVarMessages,
        'Expected no-var to report on `var x = 1` — no messages means rules are not loading',
      ).not.toHaveLength(0);
    });

    describe('test-file recognition (import-x/no-extraneous-dependencies)', () => {
      let messagesFor;

      // One ESLint run for all fixtures; the first test pays for it.
      const getMessages = (relativePath) => {
        messagesFor ??= lintProbeFiles(consumerDir, [
          ...JS_TEST_FILES,
          ...TS_TEST_FILES,
          ...JS_NON_TEST_FILES,
          ...TS_NON_TEST_FILES,
        ]);
        return messagesFor(relativePath);
      };

      it.each([...JS_TEST_FILES, ...TS_TEST_FILES])(
        '%s may import devDependencies',
        (relativePath) => {
          const messages = getMessages(relativePath);

          expect(fatalErrors(messages)).toHaveLength(0);
          expect(extraneousDependencyErrors(messages)).toHaveLength(0);
        },
        120_000,
      );

      it.each([...JS_NON_TEST_FILES, ...TS_NON_TEST_FILES])(
        '%s (not a test file) still errors on devDependency imports',
        (relativePath) => {
          const messages = getMessages(relativePath);

          expect(fatalErrors(messages)).toHaveLength(0);
          expect(extraneousDependencyErrors(messages)).toHaveLength(
            PROBE_DEV_DEPENDENCIES.length,
          );
        },
        120_000,
      );
    });
  },
);

// ---------------------------------------------------------------------------
// React config consumer suite
// ---------------------------------------------------------------------------

describe(
  'Consumer Simulation — @mikey-pro/eslint-config-react',
  { timeout: 30_000 },
  () => {
    let consumerDir;
    let jsxResults;
    let mikeyProTgzPath;
    let reactTgzPath;

    beforeAll(async () => {
      // 1. Pack both packages (react config depends on mikey-pro base)
      mikeyProTgzPath = packPackage(mikeyProConfigDir);
      reactTgzPath = packPackage(reactConfigDir);

      // 2. Create isolated consumer project
      consumerDir = createConsumerDir('react');

      // 3. Write consumer project files
      writeFileSync(
        path.join(consumerDir, 'package.json'),
        JSON.stringify(
          { name: 'test-consumer-react', private: true, type: 'module' },
          null,
          2,
        ),
      );

      writeFileSync(
        path.join(consumerDir, 'eslint.config.js'),
        `export { default } from '@mikey-pro/eslint-config-react';\n`,
      );

      // JSX test file with a simple arrow-function component
      writeFileSync(
        path.join(consumerDir, 'App.jsx'),
        [
          "import React from 'react';",
          '',
          'const App = () => <div>Hello</div>;',
          '',
          'export default App;',
          '',
        ].join('\n'),
      );

      // 4. Install both .tgz files + peer deps
      npmInstall(
        consumerDir,
        `"${mikeyProTgzPath}"`,
        `"${reactTgzPath}"`,
        'eslint',
        'prettier',
      );

      // Test-file recognition fixtures (stubbed AFTER install, see helper).
      installProbeDevDependencies(consumerDir);
      writeProbeFiles(consumerDir, [
        ...REACT_TEST_FILES,
        ...REACT_NON_TEST_FILES,
      ]);

      // Linted here: the first run loads every plugin, which on a busy machine
      // takes longer than a test's limit.
      jsxResults = runESLintInConsumer(consumerDir, 'App.jsx', {
        timeout: HOOK_TIMEOUT,
      });
    }, HOOK_TIMEOUT);

    afterAll(() => {
      try {
        if (consumerDir) {
          rmSync(consumerDir, { force: true, recursive: true });
        }
      } finally {
        for (const p of [mikeyProTgzPath, reactTgzPath].filter(Boolean)) {
          try {
            unlinkSync(p);
          } catch {
            // Best-effort
          }
        }
      }
    });

    it('installs without errors and the package.json is present', () => {
      const req = createRequire(import.meta.url);
      const installedPkgJson = path.join(
        consumerDir,
        'node_modules',
        '@mikey-pro',
        'eslint-config-react',
        'package.json',
      );
      const pkg = req(installedPkgJson);

      expect(pkg.name).toBe('@mikey-pro/eslint-config-react');
      expect(pkg.version).toBeDefined();
    });

    it('config module loads without import errors (no broken relative imports to base config)', () => {
      // This catches bugs where index.js uses broken import paths.
      // The correct import path is 'mikey-pro/eslint/base-config.js'.
      const result = runNodeScript(
        consumerDir,
        `
import config from '@mikey-pro/eslint-config-react';
if (!Array.isArray(config)) throw new Error('Expected default export to be an array');
if (config.length === 0) throw new Error('Config array is empty');
const hasReact = config.some(c => c.plugins && c.plugins.react !== undefined);
if (!hasReact) throw new Error('React plugin not found in config array');
console.log(JSON.stringify({ ok: true, entries: config.length, hasReact }));
`,
        { timeout: 30_000 },
      );

      const parsed = JSON.parse(result);
      expect(parsed.ok).toBe(true);
      expect(parsed.entries).toBeGreaterThan(0);
      expect(parsed.hasReact).toBe(true);
    });

    it('lints a JSX file with no fatal errors', () => {
      const results = jsxResults;

      expect(results).toHaveLength(1);

      const fatalErrors = results[0].messages.filter((m) => m.fatal);
      expect(
        fatalErrors,
        `Fatal errors: ${JSON.stringify(fatalErrors)}`,
      ).toHaveLength(0);
    });

    describe('test-file recognition (import-x/no-extraneous-dependencies)', () => {
      let messagesFor;

      // One ESLint run for all fixtures; the first test pays for it.
      const getMessages = (relativePath) => {
        messagesFor ??= lintProbeFiles(consumerDir, [
          ...REACT_TEST_FILES,
          ...REACT_NON_TEST_FILES,
        ]);
        return messagesFor(relativePath);
      };

      it.each(REACT_TEST_FILES)(
        '%s may import devDependencies',
        (relativePath) => {
          const messages = getMessages(relativePath);

          expect(fatalErrors(messages)).toHaveLength(0);
          expect(extraneousDependencyErrors(messages)).toHaveLength(0);
        },
        120_000,
      );

      it.each(REACT_NON_TEST_FILES)(
        '%s (not a test file) still errors on devDependency imports',
        (relativePath) => {
          const messages = getMessages(relativePath);

          expect(fatalErrors(messages)).toHaveLength(0);
          expect(extraneousDependencyErrors(messages)).toHaveLength(
            PROBE_DEV_DEPENDENCIES.length,
          );
        },
        120_000,
      );
    });
  },
);
