/**
 * With `allowImportingTsExtensions` a project may, and where Node runs the files
 * directly must, write `./arith.ts`, which `import-x/extensions` forbade.
 * Vite's template sets the flag and imports without, so both forms pass there.
 */

import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ESLint } from 'eslint';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const configPath = path.join(
  import.meta.dirname,
  '..',
  'configs',
  'eslint-config',
  'index.js',
);

const RULE = 'import-x/extensions';
const arith = 'export const one = 1;\n';
// Line 1 names the extension, line 2 does not
const main = `import { one } from './arith.ts';
import { two } from './other';

export const sum = one + two;
`;

const sources = (folder) => ({
  [`${folder}/arith.ts`]: arith,
  [`${folder}/main.ts`]: main,
  [`${folder}/other.ts`]: 'export const two = 2;\n',
});

const flagged = {
  allowImportingTsExtensions: true,
  moduleResolution: 'bundler',
  noEmit: true,
  types: [],
};
const unflagged = { moduleResolution: 'bundler', types: [] };

const fixture = {
  'base.json': { compilerOptions: flagged },
  'direct/tsconfig.json': { compilerOptions: flagged, include: ['src'] },
  ...sources('direct/src'),
  'direct/src/common.cts': main,
  'direct/src/module.mts': main,
  'direct/src/view.tsx': main,
  'inherited/tsconfig.json': { extends: '../base.json', include: ['src'] },
  ...sources('inherited/src'),
  'plain/tsconfig.json': { compilerOptions: unflagged, include: ['src'] },
  ...sources('plain/src'),
  'solution/tsconfig.app.json': {
    compilerOptions: flagged,
    include: ['src'],
  },
  // The first reference is not the one holding src/, and lacks the flag
  'solution/tsconfig.json': {
    files: [],
    references: [
      { path: './tsconfig.node.json' },
      { path: './tsconfig.app.json' },
    ],
  },
  'solution/tsconfig.node.json': {
    compilerOptions: unflagged,
    include: ['tools'],
  },
  ...sources('solution/src'),
  ...sources('solution/tools'),
};

let directory;
const startDirectory = process.cwd();
let eslint;
// Lines the rule reports, per file
const reported = {};

beforeAll(async () => {
  directory = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'mikey-pro-ts-extensions-')),
  );
  for (const [relative, content] of Object.entries(fixture)) {
    const filePath = path.join(directory, relative);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(
      filePath,
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  // Lint from the project root, as a user does: the config reads process.cwd()
  // for tsconfigRootDir, and from elsewhere the tsconfig search depends on how
  // long the two paths happen to be
  process.chdir(directory);
  eslint = new ESLint({ cwd: directory, overrideConfigFile: configPath });
  // A directory argument, as a command line run has
  for (const { filePath, messages } of await eslint.lintFiles(['.'])) {
    const relative = path.relative(directory, filePath).split(path.sep);
    expect(messages.filter(({ fatal }) => fatal)).toStrictEqual([]);
    reported[relative.join('/')] = messages
      .filter(({ ruleId }) => ruleId === RULE)
      .map(({ line }) => line);
  }
}, 240_000);

afterAll(() => {
  process.chdir(startDirectory);
  rmSync(directory, { force: true, recursive: true });
});

const severity = async (file) => {
  const { rules } = await eslint.calculateConfigForFile(
    path.join(directory, file),
  );
  return rules[RULE][0];
};

describe('imports that name a TypeScript extension', () => {
  it.each([
    ['its tsconfig', 'direct/src/main.ts'],
    ['its tsconfig, in .tsx', 'direct/src/view.tsx'],
    ['its tsconfig, in .mts', 'direct/src/module.mts'],
    ['its tsconfig, in .cts', 'direct/src/common.cts'],
    ['a tsconfig it extends', 'inherited/src/main.ts'],
    ['the referenced tsconfig holding it', 'solution/src/main.ts'],
  ])('pass, as do those without, when %s sets the flag', (_name, file) => {
    expect(reported[file]).toStrictEqual([]);
  });

  it.each([
    ['its tsconfig', 'plain/src/main.ts'],
    ['the referenced tsconfig holding it', 'solution/tools/main.ts'],
  ])('are still reported when %s lacks the flag', (_name, file) => {
    expect(reported[file]).toStrictEqual([1]);
  });

  it('turns the rule off for that file only', async () => {
    await expect(severity('direct/src/main.ts')).resolves.toBe(0);
    await expect(severity('direct/src/script.js')).resolves.toBe(2);
    await expect(severity('plain/src/main.ts')).resolves.toBe(2);
  });
});
