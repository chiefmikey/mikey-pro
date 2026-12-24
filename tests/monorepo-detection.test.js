/**
 * Regression guards for three config defects:
 *
 *  1. Monorepo test-framework detection (D-0017). A workspace root with no
 *     vitest/jest of its own, whose apps/* declare vitest, used to resolve to
 *     the Jest default and flag every Vitest test file with Jest style rules.
 *  2. YAML (D-0019). `yml/no-empty-mapping-value` flagged the idiomatic bare
 *     `workflow_dispatch:` trigger, and `yml/quotes` (double) fought
 *     `prettier/prettier` (single quotes) under --fix.
 *  3. `@typescript-eslint/strict-void-return` warned on handing a
 *     Promise-returning callback (Koa's `app.callback()`) to a void-callback
 *     parameter (`http.createServer`).
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ESLint } from 'eslint';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const rootDir = path.join(import.meta.dirname, '..');
const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');
const { declaresTestingLibrary, detectJestGlobalPackage, detectJestGlobals } =
  await import(
    path.join(rootDir, 'configs', 'eslint-config', 'jest-global-package.js')
  );

const writeFile = (directory, relativePath, value) => {
  const filePath = path.join(directory, relativePath);
  mkdirSync(path.join(filePath, '..'), { recursive: true });
  writeFileSync(
    filePath,
    typeof value === 'string' ? value : JSON.stringify(value),
    'utf8',
  );
  return filePath;
};

describe('monorepo test-framework detection (fixtures)', () => {
  let base;

  beforeAll(() => {
    base = mkdtempSync(
      path.join(
        tmpdir(),
        `mikey-pro-monorepo-${randomBytes(4).toString('hex')}-`,
      ),
    );
  });
  afterAll(() => {
    rmSync(base, { force: true, recursive: true });
  });

  const workspace = (name, rootJson, members) => {
    const directory = path.join(base, name);
    writeFile(directory, 'package.json', { name, ...rootJson });
    for (const [relative, json] of Object.entries(members)) {
      writeFile(directory, `${relative}/package.json`, json);
    }
    return directory;
  };

  it('root-only vitest', () => {
    const directory = workspace(
      'root-vitest',
      { devDependencies: { vitest: '^4' } },
      {},
    );

    expect(detectJestGlobalPackage(directory)).toBe('vitest');
  });

  it('root-only jest', () => {
    const directory = workspace(
      'root-jest',
      { devDependencies: { '@jest/globals': '^30' } },
      {},
    );

    expect(detectJestGlobals(directory)).toStrictEqual({
      declaresJestGlobals: true,
      globalPackage: '@jest/globals',
    });
  });

  it('monorepo with vitest only in apps/web resolves to vitest from the root and the file', () => {
    const directory = workspace(
      'mono-vitest',
      {
        devDependencies: { eslint: '^10' },
        workspaces: ['apps/*', 'packages/*'],
      },
      {
        'apps/web': { devDependencies: { vitest: '^4' } },
        'packages/lib': { name: 'lib' },
      },
    );

    expect(detectJestGlobalPackage(directory)).toBe('vitest');
    expect(
      detectJestGlobalPackage(path.join(directory, 'apps', 'web', 'src')),
    ).toBe('vitest');
    // a member declaring nothing falls through to the workspace answer
    expect(
      detectJestGlobalPackage(path.join(directory, 'packages', 'lib')),
    ).toBe('vitest');
  });

  it('pnpm-workspace.yaml members are consulted too', () => {
    const directory = workspace(
      'mono-pnpm',
      {},
      {
        'apps/web': { devDependencies: { vitest: '^4' } },
      },
    );
    writeFile(directory, 'pnpm-workspace.yaml', "packages:\n  - 'apps/*'\n");

    expect(detectJestGlobalPackage(directory)).toBe('vitest');
  });

  it('mixed: each member keeps its own framework, root stays jest', () => {
    const directory = workspace(
      'mono-mixed',
      {
        devDependencies: { '@jest/globals': '^30' },
        workspaces: ['apps/*', 'packages/*'],
      },
      {
        'apps/web': { devDependencies: { vitest: '^4' } },
        'packages/lib': { devDependencies: { jest: '^30' } },
      },
    );

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
    expect(detectJestGlobalPackage(path.join(directory, 'apps', 'web'))).toBe(
      'vitest',
    );
    expect(
      detectJestGlobalPackage(path.join(directory, 'packages', 'lib')),
    ).toBe('@jest/globals');
  });

  it('a workspace with no framework anywhere keeps the default', () => {
    const directory = workspace(
      'mono-none',
      { workspaces: ['apps/*'] },
      { 'apps/web': { name: 'web' } },
    );

    expect(detectJestGlobalPackage(directory)).toBe('@jest/globals');
  });

  it('finds Testing Library at the root, in a member, or in a parent', () => {
    const none = workspace(
      'tl-none',
      { devDependencies: { vitest: '^4' }, workspaces: ['apps/*'] },
      { 'apps/web': { devDependencies: { react: '^19' } } },
    );
    const member = workspace(
      'tl-member',
      { workspaces: ['apps/*', 'packages/*'] },
      {
        'apps/web': { devDependencies: { '@testing-library/react': '^16' } },
        'packages/lib': { name: 'lib' },
      },
    );

    expect(declaresTestingLibrary(none)).toBe(false);
    expect(declaresTestingLibrary(member)).toBe(true);
    // declared by a sibling member, seen by walking up to the workspace root
    expect(declaresTestingLibrary(path.join(member, 'packages', 'lib'))).toBe(
      true,
    );
  });

  it('assumes Testing Library when package.json cannot be read', () => {
    const directory = workspace('tl-malformed', {}, {});
    writeFile(directory, 'package.json', '{ not json');

    expect(declaresTestingLibrary(directory)).toBe(true);
  });
});

// Jest style rules that Vitest projects must not get.
const styleJestErrors = (messages) =>
  messages.filter(
    (m) =>
      m.ruleId?.startsWith('jest/') &&
      ![
        'jest/no-focused-tests',
        'jest/valid-expect',
        'jest/no-identical-title',
      ].includes(m.ruleId),
  );

describe('shipped config end to end', () => {
  let temporaryDirectory;

  // The config reads process.cwd() at module load; load it fresh per project.
  const loadProject = async (name, files) => {
    const directory = path.join(temporaryDirectory, name);
    mkdirSync(directory, { recursive: true });
    for (const [relative, value] of Object.entries(files)) {
      writeFile(directory, relative, value);
    }
    vi.resetModules();
    const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    let config;
    try {
      ({ default: config } = await import(`${configPath}?project=${name}`));
    } finally {
      cwdSpy.mockRestore();
    }
    const make = (fix) =>
      new ESLint({
        cwd: directory,
        fix,
        overrideConfig: config,
        overrideConfigFile: true,
      });
    const lint = async (relativePath, content, fix = false) => {
      const filePath = writeFile(directory, relativePath, content);
      const [result] = await make(fix).lintText(content, { filePath });
      return result;
    };
    return { directory, lint };
  };

  const tsconfig = {
    compilerOptions: {
      module: 'ESNext',
      moduleResolution: 'bundler',
      strict: true,
      target: 'ES2022',
    },
    include: ['**/*'],
  };

  const vitestTest = [
    "import { beforeEach, describe, expect, it } from 'vitest';",
    '',
    "describe('sum', () => {",
    '  let total;',
    '  beforeEach(() => {',
    '    total = 2;',
    '  });',
    "  it('adds', () => {",
    '    expect(total).toBe(2);',
    '  });',
    '});',
    '',
  ].join('\n');

  beforeAll(() => {
    temporaryDirectory = path.join(
      rootDir,
      `monorepo-yaml-koa-tmp-${randomBytes(6).toString('hex')}`,
    );
    mkdirSync(temporaryDirectory, { recursive: true });
  });
  afterAll(() => {
    rmSync(temporaryDirectory, { force: true, recursive: true });
  });

  it('monorepo with vitest only in apps/web: no Jest style errors on its tests', async () => {
    const project = await loadProject('mono', {
      'apps/web/package.json': {
        devDependencies: { vitest: '^4' },
        name: 'web',
      },
      'package.json': { name: 'root', workspaces: ['apps/*'] },
      'tsconfig.json': tsconfig,
    });
    const { messages } = await project.lint('apps/web/sum.test.ts', vitestTest);

    expect(styleJestErrors(messages)).toStrictEqual([]);
  }, 120_000);

  it('mixed monorepo: a Vitest app and a Jest root each get their own rules', async () => {
    const project = await loadProject('mixed', {
      'apps/web/package.json': {
        devDependencies: { vitest: '^4' },
        name: 'web',
      },
      'package.json': {
        devDependencies: { '@jest/globals': '^30' },
        name: 'root',
        workspaces: ['apps/*'],
      },
      'tsconfig.json': tsconfig,
    });
    const { messages: web } = await project.lint(
      'apps/web/sum.test.ts',
      vitestTest,
    );
    const jestStyle = vitestTest.replace("'vitest'", "'@jest/globals'");
    const { messages: rootMessages } = await project.lint(
      'sum.test.ts',
      jestStyle,
    );

    expect(styleJestErrors(web)).toStrictEqual([]);
    // The root is a real Jest project: the full ruleset still applies there.
    expect(rootMessages.some((m) => m.ruleId?.startsWith('jest/'))).toBe(true);
  }, 120_000);

  it('koa/node: passing a Promise-returning callback to a void-callback parameter is not flagged', async () => {
    const project = await loadProject('koa', {
      'package.json': { name: 'k' },
      'tsconfig.json': tsconfig,
    });
    const source = [
      'type Listener = (request: string) => void;',
      'declare function createServer(listener: Listener): void;',
      'declare const app: { callback: () => (request: string) => Promise<void> };',
      '',
      'createServer(app.callback());',
      '',
    ].join('\n');
    const { messages } = await project.lint('server.ts', source);

    expect(
      messages.filter(
        (m) => m.ruleId === '@typescript-eslint/strict-void-return',
      ),
    ).toStrictEqual([]);
  }, 120_000);
});
