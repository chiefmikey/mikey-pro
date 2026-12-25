import path from 'node:path';

import { ESLint } from 'eslint';
import jest from 'eslint-plugin-jest';

import { globalPlugins } from '../configs/eslint-config/base-config.js';

// This repository is a Vitest project, where the shipped config turns most jest
// style rules off, so the whole set is switched on here as in a Jest project.
// `*.spec.ts` is also Playwright's naming, and jest rules know nothing about
// its `test` and `expect`.
describe('jest rules and Playwright specs', () => {
  const body = `test('loads', () => {
  const value = 1;
  expect(value).toBe(1);
});
test('loads again', () => {
  expect(1).toBe(1);
});
`;
  let eslint;

  const jestRules = async (header, filePath) => {
    const [result] = await eslint.lintText(`${header}\n\n${body}`, {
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
    await jestRules('', 'warm-up.spec.js');
  }, 240_000);

  it.each(['@playwright/test', 'playwright/test'])(
    'are silent in a spec importing %s',
    async (from) => {
      await expect(
        jestRules(`import { expect, test } from '${from}';`, 'smoke.spec.js'),
      ).resolves.toStrictEqual([]);
    },
  );

  it('still run on a Jest spec', async () => {
    await expect(
      jestRules("import { expect, test } from '@jest/globals';", 'sum.spec.js'),
    ).resolves.toContain('jest/padding-around-test-blocks');
  });
});
