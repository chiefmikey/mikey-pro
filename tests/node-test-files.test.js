import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import parser from '@typescript-eslint/parser';
import { ESLint } from 'eslint';
import jest from 'eslint-plugin-jest';

import { globalPlugins } from '../configs/eslint-config/base-config.js';
import { ts } from '../configs/eslint-config/overrides.js';

// Node's and Bun's runners share Jest's file names and words. The whole jest
// set is switched on here as in a project that declares no test framework.
describe('jest rules and other test runners', () => {
  const body = `before(() => {});
beforeEach(() => {});
test('adds', () => {});
describe('group', () => {
  it('works', () => {});
});
`;
  const names = 'before, beforeEach, describe, it, test';
  let eslint;

  const jestRules = async (source, filePath = 'sum.test.js') => {
    const [result] = await eslint.lintText(source, {
      filePath: path.join(import.meta.dirname, '..', filePath),
    });
    return result.messages
      .map((message) => message.ruleId)
      .filter((ruleId) => ruleId?.startsWith('jest/'));
  };

  beforeAll(async () => {
    eslint = new ESLint({
      overrideConfig: [
        globalPlugins,
        { files: ['**/*.ts'], languageOptions: { parser } },
        {
          rules: {
            ...jest.configs['flat/all'].rules,
            // Needs type information
            'jest/no-error-equal': 'off',
            'jest/no-unnecessary-assertion': 'off',
            'jest/unbound-method': 'off',
            'jest/valid-expect-with-promise': 'off',
          },
          settings: { jest: { version: 29 } },
        },
      ],
      overrideConfigFile: true,
    });
    await jestRules('', 'warm-up.test.js');
  }, 240_000);

  it.each([
    `import { ${names} } from 'node:test';`,
    `import test, { before, beforeEach, describe, it } from 'node:test';`,
    `import * as runner from 'node:test';`,
    `import { ${names} } from 'bun:test';`,
  ])('are silent after %s', async (header) => {
    await expect(jestRules(`${header}\n\n${body}`)).resolves.toStrictEqual([]);
  });

  it.each([
    `const { ${names} } = require('node:test');`,
    `const test = require('node:test');`,
  ])('are silent in CommonJS after %s', async (header) => {
    await expect(
      jestRules(`${header}\n\n${body}`, 'sum.test.cjs'),
    ).resolves.toStrictEqual([]);
  });

  it("are silent after TypeScript's import = require", async () => {
    await expect(
      jestRules(
        `import test = require('node:test');\n\n${body}`,
        'sum.test.ts',
      ),
    ).resolves.toStrictEqual([]);
  });

  it.each([
    `import { ${names} } from '@jest/globals';`,
    // Borrowing a helper does not make a Jest file a node:test one
    `import { mock } from 'node:test';`,
    `import type { TestContext } from 'node:test';`,
  ])('still run after %s', async (header) => {
    const filePath = header.includes('import type')
      ? 'sum.test.ts'
      : 'sum.test.js';
    const source = `${header}\n\n${body}`;

    await expect(jestRules(source, filePath)).resolves.toContain(
      'jest/padding-around-test-blocks',
    );
  });
});

describe('no-floating-promises and node:test', () => {
  let directory;
  let messages;

  beforeAll(async () => {
    directory = mkdtempSync(path.join(tmpdir(), 'node-test-'));
    mkdirSync(path.join(directory, 'types'));
    writeFileSync(
      path.join(directory, 'types', 'node-test.d.ts'),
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
    writeFileSync(
      path.join(directory, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { module: 'nodenext', strict: true, types: [] },
        include: ['*.ts', 'types'],
      }),
    );
    const filePath = path.join(directory, 'sum.test.ts');
    const source = `import test from 'node:test';

const save = async (): Promise<void> => {};

test('adds', () => {});
test.skip('later');
test.todo('someday');
save();
`;
    writeFileSync(filePath, source);
    const eslint = new ESLint({
      cwd: directory,
      overrideConfig: [
        globalPlugins,
        {
          ...ts,
          languageOptions: {
            ...ts.languageOptions,
            parserOptions: {
              project: './tsconfig.json',
              tsconfigRootDir: directory,
            },
          },
          rules: {
            '@typescript-eslint/no-floating-promises':
              ts.rules['@typescript-eslint/no-floating-promises'],
          },
          settings: {},
        },
      ],
      overrideConfigFile: true,
    });
    [{ messages }] = await eslint.lintText(source, { filePath });
  }, 240_000);

  afterAll(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  it('reports only the promise that is not a test', () => {
    expect(messages.map(({ line, ruleId }) => [ruleId, line])).toStrictEqual([
      ['@typescript-eslint/no-floating-promises', 8],
    ]);
  });
});
