import path from 'node:path';

import tsPlugin from '@typescript-eslint/eslint-plugin';
import { ESLint } from 'eslint';
import jest from 'eslint-plugin-jest';
import unicorn from 'eslint-plugin-unicorn';

import { knownRules, onlyKnown } from '../configs/eslint-config/knownRules.js';

const plugins = { '@typescript-eslint': tsPlugin, jest, unicorn };

describe('known-rule lists', () => {
  it.each(Object.entries(plugins))(
    'lists every rule of the installed %s plugin',
    (prefix, plugin) => {
      const unlisted = Object.keys(plugin.rules).filter(
        (name) => !knownRules[prefix].includes(name),
      );

      expect(
        unlisted,
        'decide these rules: list them in knownRules.js',
      ).toStrictEqual([]);
    },
  );

  it('drops an unlisted rule and keeps other plugins', () => {
    expect(
      onlyKnown('unicorn', {
        'no-var': 'error',
        'unicorn/filename-case': 'error',
        'unicorn/not-released-yet': 'error',
      }),
    ).toStrictEqual({
      'no-var': 'error',
      'unicorn/filename-case': 'error',
    });
  });

  it('leaves a rule an upstream release adds to `all` off', async () => {
    const future = 'not-released-yet';
    for (const plugin of Object.values(plugins)) {
      plugin.rules[future] = { create: () => ({}), meta: { schema: [] } };
    }
    tsPlugin.configs.all.rules[`@typescript-eslint/${future}`] = 'error';
    jest.configs['flat/all'].rules[`jest/${future}`] = 'error';
    unicorn.configs.all.rules[`unicorn/${future}`] = 'error';

    // Imported after the upstream presets grew, as a consumer would see them.
    const { default: config } =
      await import('../configs/eslint-config/index.js');
    const eslint = new ESLint({
      overrideConfig: config,
      overrideConfigFile: true,
    });
    const enabled = [];
    for (const file of ['a.ts', 'a.test.ts', 'a.test.js']) {
      const resolved = await eslint.calculateConfigForFile(
        path.join(import.meta.dirname, file),
      );
      enabled.push(
        ...Object.entries(resolved.rules)
          .filter(([, [severity]]) => severity !== 0)
          .map(([name]) => name),
      );
    }

    expect(enabled.filter((name) => name.endsWith(future))).toStrictEqual([]);
    expect(enabled).toContain('jest/valid-expect');
  });
});
