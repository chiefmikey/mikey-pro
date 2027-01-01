/**
 * The wrapper around `@typescript-eslint/parser` offers what the parser offers:
 * a consumer calling `parser.clearCaches()` between runs got "not a function".
 * Clearing also has to drop the wrapper's own cache of parsed sources.
 */

import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  typescriptParser,
  typescriptScriptParser,
} from '../configs/eslint-config/typescriptParser.js';

// The copy the wrapper resolves, which need not be the one the tests would
const upstream = createRequire(
  path.join(
    import.meta.dirname,
    '..',
    'configs',
    'eslint-config',
    'typescriptParser.js',
  ),
)('@typescript-eslint/parser');

const WRAPPERS = [
  ['typescriptParser', typescriptParser],
  ['typescriptScriptParser', typescriptScriptParser],
];

// Same size and time, so only dropping the cache shows the second text
const UNCHANGED_TIME = new Date('2020-01-01T00:00:00Z');
const AS_NUMBER = 'export let value = 1111;\n';
const AS_STRING = "export let value = 'ab';\n";
const linted =
  "import { value } from '../src/dep';\nexport const copy = value;\n";

let directory;

const write = (relative, content) => {
  const filePath = path.join(directory, relative);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content);
  utimesSync(filePath, UNCHANGED_TIME, UNCHANGED_TIME);
  return filePath;
};

// The type the wrapper's program gives `copy`, in a file no tsconfig includes
const typeOfCopy = (parser) => {
  const { ast, services } = parser.parseForESLint(linted, {
    ecmaFeatures: {},
    // As the presets set it; without it `CI=true` changes how the parser works
    extraFileExtensions: ['.vue', '.svelte'],
    filePath: path.join(directory, 'tools', 'use.ts'),
    project: true,
    tsconfigRootDir: directory,
  });
  const [{ id }] = ast.body[1].declaration.declarations;
  return services.program
    .getTypeChecker()
    .typeToString(services.getTypeAtLocation(id));
};

beforeAll(() => {
  directory = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'mikey-pro-parser-')),
  );
  write('tsconfig.json', JSON.stringify({ include: ['src'] }));
  write('tools/use.ts', linted);
});

afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe.each(WRAPPERS)('%s', (name, parser) => {
  it('offers every upstream export', () => {
    expect(Object.keys(parser)).toStrictEqual(
      expect.arrayContaining(Object.keys(upstream)),
    );
    expect(parser.version).toBe(upstream.version);
    expect(parser.createProgram).toBe(upstream.createProgram);
    expect(parser.withoutProjectParserOptions).toBe(
      upstream.withoutProjectParserOptions,
    );
    expect(parser.parse('const one: number = 1;', {}).type).toBe('Program');
  });

  it('is named as its own parser', () => {
    expect(parser.meta.name).toMatch(/^mikey-pro\/typescript-/u);
    expect(parser.parseForESLint).not.toBe(upstream.parseForESLint);
  });

  it('drops the parsed sources it kept when its caches are cleared', () => {
    write('src/dep.ts', AS_NUMBER);
    parser.clearCaches();
    expect(typeOfCopy(parser)).toBe('number');

    write('src/dep.ts', AS_STRING);
    // Kept: the file looks untouched.
    expect(typeOfCopy(parser)).toBe('number');

    parser.clearCaches();
    expect(typeOfCopy(parser)).toBe('string');
  }, 90_000);
});
