/**
 * Node's own test runner shares Jest's file names and function names, and no
 * jest rule has anything true to say about it: every top-level `test()` was a
 * `jest/require-hook` error.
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

const PACKAGES = {
  bare: { name: 'bare' },
  jest: { devDependencies: { jest: '^30' }, name: 'jest-package' },
};

const cases = "test('adds', () => {\n  assert.equal(1 + 1, 2);\n});\n";
const assertImport = "import assert from 'node:assert/strict';\n";
const assertRequire = "const assert = require('node:assert/strict');\n";

// Every way a file loads the runner: [name, extension, header]
const LOADS = [
  ['a default import', 'js', `${assertImport}import test from 'node:test';\n`],
  [
    'a named import',
    'ts',
    `${assertImport}import { test } from 'node:test';\n`,
  ],
  ['require', 'cjs', `${assertRequire}const test = require('node:test');\n`],
  [
    'a destructured require',
    'cjs',
    `${assertRequire}const { test } = require('node:test');\n`,
  ],
  [
    'a member of require',
    'cjs',
    `${assertRequire}const test = require('node:test').test;\n`,
  ],
  [
    'import-equals',
    'cts',
    `${assertImport}import test = require('node:test');\n`,
  ],
];

const jestFile = `import { expect, test } from '@jest/globals';

test('adds', () => {
  expect(1 + 1).toBe(2);
});
`;

// Named in the file, but not what runs it
const lookalikes = [
  ['a type import', "import type { TestContext } from 'node:test';\n"],
  ['a longer name', "import 'node:test/reporters';\n"],
];

let directory;
let eslint;

const jestFindings = async (packageName, fileName, content) => {
  const filePath = path.join(directory, packageName, fileName);
  writeFileSync(filePath, content);
  const [{ messages }] = await eslint.lintText(content, { filePath });
  expect(messages.filter(({ fatal }) => fatal)).toStrictEqual([]);
  return messages
    .map(({ ruleId }) => ruleId)
    .filter((ruleId) => ruleId?.startsWith('jest/'));
};

beforeAll(async () => {
  directory = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'mikey-pro-node-test-')),
  );
  for (const [name, packageJson] of Object.entries(PACKAGES)) {
    mkdirSync(path.join(directory, name));
    writeFileSync(
      path.join(directory, name, 'package.json'),
      JSON.stringify(packageJson),
    );
    writeFileSync(
      path.join(directory, name, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { types: [] }, include: ['**/*'] }),
    );
  }
  eslint = new ESLint({ cwd: directory, overrideConfigFile: configPath });
  await jestFindings('bare', 'warm-up.test.ts', 'export const warm = 1;\n');
}, 240_000);

afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe.each(Object.keys(PACKAGES))('in the %s package', (packageName) => {
  it.each(LOADS)(
    'no jest rule reports on a file loading node:test by %s',
    async (_name, extension, header) => {
      await expect(
        jestFindings(
          packageName,
          `runner.test.${extension}`,
          `${header}\n${cases}`,
        ),
      ).resolves.toStrictEqual([]);
    },
    90_000,
  );

  it('no jest rule reports on a file running on bun:test', async () => {
    await expect(
      jestFindings(
        packageName,
        'bun.test.ts',
        `${assertImport}import { test } from 'bun:test';\n\n${cases}`,
      ),
    ).resolves.toStrictEqual([]);
  }, 90_000);

  it('keeps the findings of a Jest file', async () => {
    await expect(
      jestFindings(packageName, 'sum.test.js', jestFile),
    ).resolves.toContain('jest/require-top-level-describe');
  }, 90_000);

  it.each(lookalikes)(
    'keeps them where the file has only %s',
    async (_name, header) => {
      await expect(
        jestFindings(packageName, 'other.test.ts', `${header}\n${jestFile}`),
      ).resolves.toContain('jest/require-top-level-describe');
    },
    90_000,
  );
});

describe('no-floating-promises and node:test', () => {
  const source = `import test from 'node:test';

const save = async (): Promise<void> => {};

test('adds', () => {});
test.skip('later');
test.todo('someday');
save();
`;

  it('reports only the promise that is not a test', async () => {
    const root = path.join(directory, 'bare');
    mkdirSync(path.join(root, 'types'));
    writeFileSync(
      path.join(root, 'types', 'node-test.d.ts'),
      `declare module 'node:test' {
  function test(name: string, fn: () => void): Promise<void>;
  namespace test {
    function skip(name: string): Promise<void>;
    function todo(name: string): Promise<void>;
  }
  export default test;
}
`,
    );
    const filePath = path.join(root, 'promises.test.ts');
    writeFileSync(filePath, source);

    const [{ messages }] = await eslint.lintText(source, { filePath });

    expect(
      messages
        .filter(({ ruleId }) => ruleId?.endsWith('no-floating-promises'))
        .map(({ line }) => line),
    ).toStrictEqual([8]);
  }, 90_000);
});
