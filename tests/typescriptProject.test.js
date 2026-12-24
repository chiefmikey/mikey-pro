/**
 * Solution-style tsconfig roots
 *
 * Vite and new Angular CLI projects have a root tsconfig.json that holds only
 * `references`. `parserOptions.project: true` picks it, it includes nothing, and
 * every TypeScript file failed with a fatal parsing error. The config now lists
 * the referenced configs there.
 *
 * Two layers: unit tests for `detectTypescriptProject` over temp tsconfig
 * fixtures, and end-to-end lints of temp projects through the shipped config
 * loaded with process.cwd() pointed at them.
 */

import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ESLint } from 'eslint';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const FLOATING_RULE = '@typescript-eslint/no-floating-promises';
const UNRESOLVED_RULE = 'import-x/no-unresolved';
const NESTED_GLOB = './*/**/tsconfig.json';

const rootDir = path.join(import.meta.dirname, '..');
const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');
const angularPath = path.join(
  rootDir,
  'configs',
  'eslint-config-angular',
  'index.js',
);
const { detectTypescriptProject } = await import(
  path.join(rootDir, 'configs', 'eslint-config', 'typescriptProject.js')
);

let base;

// Writes `files` (path to text or JSON value) into a new directory under `base`.
const project = (name, files) => {
  const directory = path.join(base, name);
  mkdirSync(directory, { recursive: true });
  for (const [relativePath, content] of Object.entries(files)) {
    const filePath = path.join(directory, relativePath);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(
      filePath,
      typeof content === 'string' ? content : JSON.stringify(content),
      'utf8',
    );
  }
  return directory;
};

// The shipped configs read process.cwd() when they are first evaluated.
const loadConfig = async (entry, directory) => {
  vi.resetModules();
  const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(directory);
  try {
    const { default: config } = await import(`${entry}?project=${directory}`);
    return config;
  } finally {
    cwdSpy.mockRestore();
  }
};

const linter = (directory, config) => {
  const eslint = new ESLint({
    cwd: directory,
    overrideConfig: config,
    overrideConfigFile: true,
  });
  return async (relativePath) => {
    const filePath = path.join(directory, relativePath);
    const [result] = await eslint.lintText(readFileSync(filePath, 'utf8'), {
      filePath,
    });
    return result.messages;
  };
};

const fatal = (messages) => messages.filter((message) => message.fatal);
const ruleIds = (messages) => messages.map((message) => message.ruleId);

beforeAll(() => {
  // realpath: macOS tmpdir is a symlink, TypeScript reports the real path
  base = realpathSync(mkdtempSync(path.join(tmpdir(), 'typescript-project-')));
});

afterAll(() => {
  rmSync(base, { force: true, recursive: true });
});

const solution = (...paths) => ({
  files: [],
  references: paths.map((path) => ({ path })),
});
const included = { include: ['src'] };

describe('detectTypescriptProject', () => {
  it('lists the referenced configs of a solution-style root', () => {
    const directory = project('solution', {
      'tsconfig.app.json': included,
      'tsconfig.json': solution('./tsconfig.app.json', 'tsconfig.node.json'),
      'tsconfig.node.json': included,
    });

    expect(detectTypescriptProject(directory)).toStrictEqual([
      './tsconfig.app.json',
      './tsconfig.node.json',
      NESTED_GLOB,
    ]);
  });

  it.each([
    ['a plain tsconfig', { include: ['src'] }],
    ['files that are not empty', { ...solution('./lib'), files: ['a.ts'] }],
    ['an include beside empty files', { ...solution('./lib'), ...included }],
    ['references without files', { references: [{ path: './lib' }] }],
    ['empty references', { files: [], references: [] }],
    ['empty files alone', { files: [] }],
    ['malformed JSON', '{ "files": [], "references": ['],
    ['an empty file', ''],
    ['null', 'null'],
    ['non-object references', { files: [], references: [null, 'lib', {}] }],
  ])('returns true for %s', (name, tsconfig) => {
    const directory = project(`plain ${name}`, {
      'lib/tsconfig.json': included,
      'tsconfig.json': tsconfig,
    });

    expect(detectTypescriptProject(directory)).toBe(true);
  });

  it('returns true without a tsconfig.json', () => {
    expect(detectTypescriptProject(project('none', {}))).toBe(true);
  });

  it('returns true when tsconfig.json is a directory', () => {
    const directory = project('directory', {
      'tsconfig.json/keep.txt': '',
    });

    expect(detectTypescriptProject(directory)).toBe(true);
  });

  it('reads comments, trailing commas and a byte order mark', () => {
    const directory = project('jsonc', {
      'tsconfig.app.json': included,
      'tsconfig.json': [
        '\uFEFF{',
        '  // solution file',
        '  "files": [],',
        '  /* one project */',
        '  "references": [{ "path": "./tsconfig.app.json" },],',
        '}',
      ].join('\n'),
    });

    expect(detectTypescriptProject(directory)).toStrictEqual([
      './tsconfig.app.json',
      NESTED_GLOB,
    ]);
  });

  it('resolves directory references and skips missing ones', () => {
    const directory = project('directories', {
      'packages/a/tsconfig.json': included,
      'tsconfig.json': solution('./packages/a', './packages/b', './gone.json'),
    });

    expect(detectTypescriptProject(directory)).toStrictEqual([
      './packages/a/tsconfig.json',
      NESTED_GLOB,
    ]);
  });

  it('returns true when no referenced config exists', () => {
    const directory = project('all-missing', {
      'tsconfig.json': solution('./gone.json'),
    });

    expect(detectTypescriptProject(directory)).toBe(true);
  });

  it('follows solution-style references and stops at cycles', () => {
    const directory = project('cycle', {
      'nested/tsconfig.json': solution('..', '.', './tsconfig.lib.json'),
      'nested/tsconfig.lib.json': included,
      'tsconfig.json': solution('./nested', './tsconfig.json'),
    });

    expect(detectTypescriptProject(directory)).toStrictEqual([
      './nested/tsconfig.lib.json',
      NESTED_GLOB,
    ]);
  });

  it('writes a reference outside the root as a relative path', () => {
    const directory = project('outside', {
      'app/tsconfig.json': solution('../shared'),
      'shared/tsconfig.json': included,
    });

    expect(detectTypescriptProject(path.join(directory, 'app'))).toStrictEqual([
      '../shared/tsconfig.json',
      NESTED_GLOB,
    ]);
  });
});

const floating = (from) =>
  [
    `import { load } from '${from}';`,
    '',
    'export const start = (): void => {',
    '  load();',
    '};',
    '',
  ].join('\n');

describe('a Vite-style project through the shipped config', () => {
  const compilerOptions = {
    module: 'esnext',
    moduleResolution: 'bundler',
    noEmit: true,
    strict: true,
    target: 'es2022',
  };
  // A call of an async function that nobody waits for: only type information
  // can tell that `load()` returns a promise.
  const loadModule =
    'export const load = async (): Promise<number> => await Promise.resolve(1);\n';
  let directory;
  let config;
  let lint;
  let cwdSpy;

  beforeAll(async () => {
    directory = project('vite', {
      'package.json': { devDependencies: { vitest: '^4.0.0' }, name: 'vite' },
      'packages/tool/src/index.ts': floating('./load'),
      'packages/tool/src/load.ts': loadModule,
      'packages/tool/tsconfig.json': { compilerOptions, include: ['src'] },
      'src/app.test.ts': floating('@/lib/load'),
      'src/App.tsx': floating('@/lib/load'),
      'src/lib/load.ts': loadModule,
      'src/missing.ts': floating('@/lib/missing'),
      'tools/check.ts': floating('../src/lib/load'),
      'tsconfig.app.json': {
        compilerOptions: {
          ...compilerOptions,
          jsx: 'preserve',
          paths: { '@/*': ['./src/*'] },
        },
        include: ['src'],
      },
      'tsconfig.json': solution('./tsconfig.app.json', './tsconfig.node.json'),
      'tsconfig.lint.json': { compilerOptions, include: ['tools'] },
      'tsconfig.node.json': {
        compilerOptions,
        include: ['vite.config.ts'],
      },
      'vite.config.ts': floating('./src/lib/load'),
      'web/app/load.ts': loadModule,
      // A solution-style config below the root
      'web/app/main.ts': floating('./load'),
      'web/tsconfig.app.json': { compilerOptions, include: ['app'] },
      'web/tsconfig.json': solution('./tsconfig.app.json'),
    });
    config = await loadConfig(configPath, directory);
    // The import resolver also looks for tsconfig.json from process.cwd() while
    // linting, as when ESLint runs in the project
    cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(directory);
    lint = linter(directory, config);
    // Pay the one-time plugin / TypeScript program cost under hookTimeout
    await lint('src/App.tsx');
  }, 240_000);

  afterAll(() => {
    cwdSpy?.mockRestore();
  });

  it.each(['src/App.tsx', 'src/app.test.ts', 'vite.config.ts'])(
    'lints %s with real type information',
    async (file) => {
      const messages = await lint(file);

      expect(fatal(messages)).toStrictEqual([]);
      expect(ruleIds(messages)).toContain(FLOATING_RULE);
      expect(ruleIds(messages)).not.toContain(UNRESOLVED_RULE);
    },
  );

  it('still reports an alias import that leads nowhere', async () => {
    expect(ruleIds(await lint('src/missing.ts'))).toContain(UNRESOLVED_RULE);
  });

  it('lints a nested package with its own tsconfig.json', async () => {
    const messages = await lint('packages/tool/src/index.ts');

    expect(fatal(messages)).toStrictEqual([]);
    expect(ruleIds(messages)).toContain(FLOATING_RULE);
  });

  // Without the referenced compiler options the typed rules report that
  // `strictNullChecks` is off, on a project that turns `strict` on.
  it('lints a file no referenced config includes with their options', async () => {
    const messages = await lint('tools/check.ts');

    expect(fatal(messages)).toStrictEqual([]);
    expect(ruleIds(messages)).toContain(FLOATING_RULE);
    expect(
      messages.filter((message) =>
        message.message.includes('strictNullChecks'),
      ),
    ).toStrictEqual([]);
  });

  it('lets a consumer set its own `project`', async () => {
    const eslint = new ESLint({
      cwd: directory,
      overrideConfig: [
        ...config,
        {
          files: ['**/*.ts'],
          languageOptions: {
            parserOptions: { project: './tsconfig.lint.json' },
          },
        },
      ],
      overrideConfigFile: true,
    });
    const { languageOptions } =
      await eslint.calculateConfigForFile('tools/check.ts');

    expect(languageOptions.parserOptions.project).toBe('./tsconfig.lint.json');
  });

  it('lints a solution-style config below the root', async () => {
    const messages = await linter(
      directory,
      // What a root tsconfig that is not solution-style gives
      [
        ...config,
        {
          files: ['**/*.ts'],
          languageOptions: { parserOptions: { project: true } },
        },
      ],
    )('web/app/main.ts');

    expect(fatal(messages)).toStrictEqual([]);
    expect(ruleIds(messages)).toContain(FLOATING_RULE);
  });
});

const angularProject = async (name, tsconfig) => {
  const directory = project(name, {
    'tsconfig.app.json': included,
    'tsconfig.json': tsconfig,
  });
  const config = await loadConfig(angularPath, directory);
  return config.find((entry) => entry.plugins?.['@angular-eslint'])
    .languageOptions.parserOptions.project;
};

describe('the Angular config', () => {
  it('lists the referenced configs of a solution-style root', async () => {
    await expect(
      angularProject('angular-solution', solution('./tsconfig.app.json')),
    ).resolves.toStrictEqual(['./tsconfig.app.json', NESTED_GLOB]);
  });

  it('keeps ./tsconfig.json otherwise', async () => {
    await expect(angularProject('angular-plain', included)).resolves.toBe(
      './tsconfig.json',
    );
  });
});

describe('published packages', () => {
  it.each([
    ['configs/package.json', 'eslint-config/typescriptProject.js'],
    ['configs/eslint-config/package.json', 'typescriptProject.js'],
  ])('%s ships the new module', (manifest, file) => {
    const { files } = JSON.parse(
      readFileSync(path.join(rootDir, manifest), 'utf8'),
    );

    expect(files).toContain(file);
  });
});
