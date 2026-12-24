/**
 * Jest globalPackage detection (10.3.13 regression guard)
 *
 * eslint-plugin-jest (parseJestFnCall.js resolveToJestFn) treats an IMPORTED
 * identifier as a jest function only when its import source equals the single
 * `settings.jest.globalPackage` string; un-imported globals always count.
 * overrides.js used to hardcode 'vitest', so a Jest project doing
 * `import { describe, beforeEach } from '@jest/globals'` had every top-level
 * describe/hook flagged by `jest/require-hook`. The value is now detected per
 * consumer project from the nearest package.json.
 *
 * Two layers:
 *   1. Unit tests for `detectJestGlobalPackage` / `detectJestGlobals` over temp
 *      package.json fixtures.
 *   2. End-to-end: load the shipped flat config as a project rooted in a
 *      fixture directory (process.cwd() is what the config reads at module
 *      load), lint real Jest-style and Vitest-style test files, and assert no
 *      `jest/require-hook` messages. Reverting the override to a hardcoded
 *      value turns the Jest-style case red.
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ESLint } from 'eslint';
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const REQUIRE_HOOK_RULE = 'jest/require-hook';
const PREFER_IMPORTING_RULE = 'jest/prefer-importing-jest-globals';

const rootDir = path.join(import.meta.dirname, '..');
const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');
// Loaded by path (not a package specifier): the module under test lives in the
// sibling configs/ package, and the package is not self-resolvable from tests/.
const { detectJestGlobalPackage, detectJestGlobals } = await import(
  path.join(rootDir, 'configs', 'eslint-config', 'jest-global-package.js')
);

const writeJson = (directory, relativePath, value) => {
  const filePath = path.join(directory, relativePath);
  mkdirSync(path.join(filePath, '..'), { recursive: true });
  writeFileSync(
    filePath,
    typeof value === 'string' ? value : JSON.stringify(value),
    'utf8',
  );
};

describe('detectJestGlobalPackage', () => {
  let base;

  const project = (name, packageJson) => {
    const directory = path.join(base, name);
    mkdirSync(directory, { recursive: true });
    if (packageJson !== undefined) {
      writeJson(directory, 'package.json', packageJson);
    }
    return directory;
  };

  beforeAll(() => {
    // os tmpdir, not the repo: the "missing package.json" case walks up to the
    // filesystem root and must not find this repo's own package.json.
    base = mkdtempSync(path.join(tmpdir(), 'jest-global-package-unit-'));
  });

  afterAll(() => {
    rmSync(base, { force: true, recursive: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each([
    [
      '@jest/globals in devDependencies',
      { devDependencies: { '@jest/globals': '^30' } },
    ],
    [
      '@jest/globals in dependencies',
      { dependencies: { '@jest/globals': '^30' } },
    ],
    [
      '@jest/globals in peerDependencies',
      { peerDependencies: { '@jest/globals': '*' } },
    ],
    [
      '@jest/globals in optionalDependencies',
      { optionalDependencies: { '@jest/globals': '*' } },
    ],
  ])('returns @jest/globals when declared: %s', (name, packageJson) => {
    expect(detectJestGlobalPackage(project(name, packageJson))).toBe(
      '@jest/globals',
    );
  });

  it('prefers @jest/globals over vitest when both are declared', () => {
    const directory = project('both', {
      devDependencies: { '@jest/globals': '^30', vitest: '^4' },
    });

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it('returns vitest when only vitest is declared', () => {
    const directory = project('vitest-only', {
      devDependencies: { vitest: '^4' },
    });

    expect(detectJestGlobalPackage(directory)).toBe('vitest');
  });

  it('prefers vitest over a bare jest dependency', () => {
    const directory = project('vitest-and-jest', {
      devDependencies: { jest: '^30', vitest: '^4' },
    });

    expect(detectJestGlobalPackage(directory)).toBe('vitest');
  });

  it('returns @jest/globals when only jest is declared', () => {
    const directory = project('jest-only', {
      devDependencies: { jest: '^30' },
    });

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it('returns the plugin default when no test framework is declared', () => {
    const directory = project('none', { devDependencies: { eslint: '^10' } });

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it('walks up from a nested directory to the nearest package.json', () => {
    const directory = project('walk-up', { devDependencies: { vitest: '^4' } });
    const nested = path.join(directory, 'src', 'deep', 'dir');
    mkdirSync(nested, { recursive: true });

    expect(detectJestGlobalPackage(nested)).toBe('vitest');
  });

  it('uses the nearest package.json, not an ancestor one', () => {
    const directory = project('monorepo', {
      devDependencies: { vitest: '^4' },
    });
    writeJson(directory, 'packages/app/package.json', {
      devDependencies: { '@jest/globals': '^30' },
    });

    expect(
      detectJestGlobalPackage(path.join(directory, 'packages', 'app')),
    ).toBe('@jest/globals');
  });

  it('falls back to the default when there is no package.json', () => {
    const directory = project('missing');

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it('falls back to the default for a malformed package.json', () => {
    const directory = project('malformed', '{ "devDependencies": { vitest');

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it('does not trust an ancestor when the nearest package.json is malformed', () => {
    const directory = project('malformed-nested', {
      devDependencies: { vitest: '^4' },
    });
    writeJson(directory, 'packages/app/package.json', '{ nope');

    expect(
      detectJestGlobalPackage(path.join(directory, 'packages', 'app')),
    ).toBe('@jest/globals');
  });

  it.each([
    ['null', 'null'],
    ['an array', '[]'],
    ['a string', '"vitest"'],
    ['non-object dependency fields', '{"devDependencies":"vitest"}'],
  ])('falls back to the default when package.json is %s', (name, content) => {
    const directory = project(`shape-${name}`, content);

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it('falls back to the default when package.json is a directory', () => {
    const directory = project('dir-package-json');
    mkdirSync(path.join(directory, 'package.json'));

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it.each([
    [{ devDependencies: { '@jest/globals': '^30' } }, true, '@jest/globals'],
    [
      { devDependencies: { '@jest/globals': '^30', vitest: '^4' } },
      true,
      '@jest/globals',
    ],
    [{ devDependencies: { vitest: '^4' } }, false, 'vitest'],
    [{ devDependencies: { jest: '^30' } }, false, '@jest/globals'],
    [{ devDependencies: {} }, false, '@jest/globals'],
    ['{ malformed', false, '@jest/globals'],
  ])(
    'detectJestGlobals reports declaresJestGlobals only when @jest/globals is declared (%j)',
    (packageJson, declaresJestGlobals, globalPackage) => {
      const directory = project(
        `globals-${JSON.stringify(packageJson)}`,
        packageJson,
      );

      expect(detectJestGlobals(directory)).toStrictEqual({
        declaresJestGlobals,
        globalPackage,
      });
    },
  );

  it('detectJestGlobals falls back without throwing when there is no package.json', () => {
    expect(detectJestGlobals(project('globals-missing'))).toStrictEqual({
      declaresJestGlobals: false,
      globalPackage: '@jest/globals',
    });
  });

  it('defaults startDir to process.cwd()', () => {
    const directory = project('cwd', { devDependencies: { vitest: '^4' } });
    vi.spyOn(process, 'cwd').mockReturnValue(directory);

    expect(detectJestGlobalPackage()).toBe('vitest');
  });
});

const requireHook = (messages) =>
  messages.filter((message) => message.ruleId === REQUIRE_HOOK_RULE);
const fatal = (messages) => messages.filter((message) => message.fatal);
const validExpect = (messages) =>
  messages.filter((message) => message.ruleId === 'jest/valid-expect');
const preferImporting = (messages) =>
  messages.filter((message) => message.ruleId === PREFER_IMPORTING_RULE);

describe('jest rules with the shipped flat config', () => {
  const jestTestFile = [
    "import { beforeEach, describe, expect, it } from '@jest/globals';",
    '',
    "describe('sum', () => {",
    '  let total;',
    '',
    '  beforeEach(() => {',
    '    total = 1 + 1;',
    '  });',
    '',
    "  it('adds', () => {",
    '    expect(total).toBe(2);',
    '  });',
    '});',
    '',
  ].join('\n');

  const vitestTestFile = jestTestFile.replace('@jest/globals', 'vitest');

  // Same test with no import at all: relies on injected globals.
  const globalsTestFile = jestTestFile.split('\n').slice(2).join('\n');

  // Not a hook, not inside a describe: the rule must still fire on this, so a
  // "zero hits" result cannot come from the rule being switched off.
  const trulyBadFile = [
    "import { describe, it } from 'vitest';",
    '',
    'setupDatabase();',
    '',
    "describe('x', () => {",
    "  it('y', () => {});",
    '});',
    '',
  ].join('\n');

  let temporaryDirectory;
  const projects = {};

  // The shipped config reads process.cwd() when overrides.js is first
  // evaluated, so load it fresh with cwd pointed at the fixture project, then
  // lint from that project. ts-aware blocks also take tsconfigRootDir from it.
  const createProject = async (name, devDependencies) => {
    const directory = path.join(temporaryDirectory, name);
    mkdirSync(directory, { recursive: true });
    writeJson(directory, 'package.json', { devDependencies, name });
    writeJson(directory, 'tsconfig.json', {
      extends: '../../tsconfig.json',
      include: ['**/*'],
    });

    vi.resetModules();
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    let config;
    try {
      ({ default: config } = await import(`${configPath}?project=${name}`));
    } finally {
      cwdSpy.mockRestore();
    }

    const eslint = new ESLint({
      cwd: directory,
      overrideConfig: config,
      overrideConfigFile: true,
    });
    const fixer = new ESLint({
      cwd: directory,
      fix: true,
      overrideConfig: config,
      overrideConfigFile: true,
    });
    const run = async (instance, relativePath, content) => {
      // typescript-eslint's `project` lookup needs the file on disk.
      const filePath = path.join(directory, relativePath);
      writeFileSync(filePath, content, 'utf8');
      const [result] = await instance.lintText(content, { filePath });
      return result;
    };
    const lint = async (relativePath, content) => {
      const { messages } = await run(eslint, relativePath, content);
      return messages;
    };
    // Output of a `--fix` pass (the source text when nothing was fixed).
    const fix = async (relativePath, content) => {
      const { output } = await run(fixer, relativePath, content);
      return output ?? content;
    };
    return { config, directory, fix, lint };
  };

  beforeAll(async () => {
    temporaryDirectory = path.join(
      rootDir,
      `jest-global-package-tmp-${randomBytes(6).toString('hex')}`,
    );
    mkdirSync(temporaryDirectory, { recursive: true });

    projects.jest = await createProject('jest-project', {
      '@jest/globals': '^30.0.0',
      jest: '^30.0.0',
    });
    projects.vitest = await createProject('vitest-project', {
      vitest: '^4.0.0',
    });
    projects.plainJest = await createProject('plain-jest-project', {
      jest: '^30.0.0',
    });

    // Pay the one-time plugin / TypeScript program cost here, under
    // hookTimeout, instead of inside the first test.
    await projects.jest.lint('warmup.test.js', 'export const warmup = 1;\n');
    await projects.jest.lint('warmup.test.ts', 'export const warmup = 1;\n');
    await projects.vitest.lint('warmup.test.js', 'export const warmup = 1;\n');
    await projects.vitest.lint('warmup.test.ts', 'export const warmup = 1;\n');
    await projects.plainJest.lint(
      'warmup.test.js',
      'export const warmup = 1;\n',
    );
    await projects.plainJest.lint(
      'warmup.test.ts',
      'export const warmup = 1;\n',
    );
  }, 240_000);

  afterAll(() => {
    rmSync(temporaryDirectory, { force: true, recursive: true });
  });

  it.each(['js', 'ts'])(
    'does not flag @jest/globals imports in a Jest project (.test.%s)',
    async (extension) => {
      const messages = await projects.jest.lint(
        `example.test.${extension}`,
        jestTestFile,
      );

      expect(fatal(messages)).toStrictEqual([]);
      expect(requireHook(messages)).toStrictEqual([]);
    },
  );

  it.each(['js', 'ts'])(
    'does not flag vitest imports in a Vitest project (.test.%s)',
    async (extension) => {
      const messages = await projects.vitest.lint(
        `example.test.${extension}`,
        vitestTestFile,
      );

      expect(fatal(messages)).toStrictEqual([]);
      expect(requireHook(messages)).toStrictEqual([]);
    },
  );

  it('resolves globalPackage per project in both test overrides', async () => {
    for (const [project, expected] of [
      [projects.jest, '@jest/globals'],
      [projects.vitest, 'vitest'],
    ]) {
      for (const extension of ['js', 'ts']) {
        const eslint = new ESLint({
          cwd: project.directory,
          overrideConfig: project.config,
          overrideConfigFile: true,
        });
        const calculated = await eslint.calculateConfigForFile(
          path.join(project.directory, `example.test.${extension}`),
        );

        expect(calculated.settings.jest.globalPackage).toBe(expected);
      }
    }
  });

  // `globals: { jest: true }` declared only a global called "jest", so every
  // unimported describe/it/expect was "not defined" up to 10.3.20.
  it.each([
    ['jest', 'js', 'jest.fn'],
    ['jest', 'ts', 'jest.fn'],
    ['plainJest', 'js', 'jest.fn'],
    ['vitest', 'js', 'vi.fn'],
    ['vitest', 'ts', 'vi.fn'],
  ])(
    'knows unimported test functions, and only those (%s, .test.%s)',
    async (name, extension, mock) => {
      const messages = await projects[name].lint(
        `globals.test.${extension}`,
        `${globalsTestFile}${mock}();\nnotDefinedAnywhere();\n`,
      );
      const undefinedNames = messages
        .filter((message) => message.ruleId === 'no-undef')
        .map((message) => message.message);

      expect(fatal(messages)).toStrictEqual([]);
      // TypeScript files leave undefined names to `tsc` (`no-undef` is off).
      expect(undefinedNames).toStrictEqual(
        extension === 'ts' ? [] : ["'notDefinedAnywhere' is not defined."],
      );
    },
  );

  it('still reports jest/require-hook for a real violation in a Jest project', async () => {
    const messages = await projects.jest.lint(
      'bad.test.js',
      trulyBadFile.replace('vitest', '@jest/globals'),
    );

    expect(requireHook(messages)).toHaveLength(1);
  });

  // Vitest projects get correctness rules only: the opinionated Jest style
  // rules produced thousands of non-defect errors on real Vitest repos.
  const styleFile = [
    "import { beforeEach, describe, expect, it } from 'vitest';",
    '',
    "describe('thing', () => {",
    '  let value;',
    '  beforeEach(() => {',
    '    value = 1;',
    '  });',
    "  it('Adds', () => {",
    '    expect(value).toEqual(1);',
    '  });',
    '});',
    '',
  ].join('\n');
  const focusedFile = [
    "import { describe, expect, it } from 'vitest';",
    '',
    "describe('thing', () => {",
    "  it.only('x', () => {",
    '    expect(1).toBe(1);',
    '  });',
    '});',
    '',
  ].join('\n');
  const STYLE_RULES = new Set([
    'jest/no-hooks',
    'jest/padding-around-all',
    'jest/prefer-expect-assertions',
    'jest/prefer-lowercase-title',
    'jest/prefer-strict-equal',
  ]);

  it.each(['js', 'ts'])(
    'keeps Jest style rules off in a Vitest project but on in a Jest project (.test.%s)',
    async (extension) => {
      const file = `style.test.${extension}`;
      const vitestMessages = await projects.vitest.lint(file, styleFile);
      const jestMessages = await projects.jest.lint(
        file,
        styleFile.replace('vitest', '@jest/globals'),
      );
      const vitestHits = vitestMessages.filter((message) =>
        STYLE_RULES.has(message.ruleId),
      );
      const jestHits = jestMessages.filter((message) =>
        STYLE_RULES.has(message.ruleId),
      );

      expect(vitestHits).toStrictEqual([]);
      expect(jestHits.length).toBeGreaterThan(0);
    },
  );

  it('still reports correctness rules (no-focused-tests) in a Vitest project', async () => {
    const messages = await projects.vitest.lint('focused.test.js', focusedFile);

    expect(
      messages.filter((message) => message.ruleId === 'jest/no-focused-tests'),
    ).toHaveLength(1);
  });

  // Vitest's expect(value, message) is valid; Jest's second argument is not.
  const withMessage = [
    "import { expect, it } from 'vitest';",
    '',
    "it('x', () => {",
    "  expect(1 + 1, 'sum is two').toBe(2);",
    '});',
    '',
  ].join('\n');

  it.each(['js', 'ts'])(
    'accepts expect(value, message) in a Vitest project (.test.%s)',
    async (extension) => {
      const messages = await projects.vitest.lint(
        `message.test.${extension}`,
        withMessage,
      );

      expect(validExpect(messages)).toStrictEqual([]);
    },
  );

  it('still rejects expect(value, message) in a Jest project', async () => {
    const messages = await projects.jest.lint(
      'message.test.js',
      withMessage.replace('vitest', '@jest/globals'),
    );

    expect(validExpect(messages)).toHaveLength(1);
  });

  // eslint-plugin-jest's prefer-importing-jest-globals autofix hardcodes
  // `from '@jest/globals'` whatever settings.jest.globalPackage says, so it is
  // only on for projects that declare @jest/globals.

  it.each(['js', 'ts'])(
    'does not report or inject @jest/globals in a Vitest-globals project (.test.%s)',
    async (extension) => {
      const file = `globals.test.${extension}`;
      const messages = await projects.vitest.lint(file, globalsTestFile);
      const fixed = await projects.vitest.fix(file, globalsTestFile);

      expect(preferImporting(messages)).toStrictEqual([]);
      expect(fixed).not.toContain('@jest/globals');
    },
  );

  it.each(['js', 'ts'])(
    'does not report or inject @jest/globals in a jest project that does not declare it (.test.%s)',
    async (extension) => {
      const file = `globals.test.${extension}`;
      const messages = await projects.plainJest.lint(file, globalsTestFile);
      const fixed = await projects.plainJest.fix(file, globalsTestFile);

      expect(preferImporting(messages)).toStrictEqual([]);
      expect(fixed).not.toContain('@jest/globals');
    },
  );

  it.each(['js', 'ts'])(
    'reports an un-imported describe when @jest/globals is declared (.test.%s)',
    async (extension) => {
      const messages = await projects.jest.lint(
        `globals.test.${extension}`,
        globalsTestFile,
      );

      expect(preferImporting(messages).length).toBeGreaterThan(0);
    },
  );
});
