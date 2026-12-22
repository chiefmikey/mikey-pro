/**
 * Deprecated-rule replacement guard (html-eslint 0.68 regression)
 *
 * html-eslint 0.68 renamed `no-extra-spacing-attrs` to `no-extra-spacing-tags`
 * (the old name stays as a deprecated alias) and its `flat/recommended` turns
 * the NEW name on. htmlConfig only switched the OLD name off, so every consumer
 * got an error on Prettier-formatted void tags (`<meta charset="UTF-8" />`)
 * that Prettier puts back and nobody can fix by hand.
 *
 * The general guard: for every plugin rule a shipped config object sets, if the
 * rule is deprecated and names replacements, the replacement must agree with
 * it in that same config object. A spread `flat/recommended` already puts the
 * replacement key in the object, so "is it set" cannot tell a deliberate
 * setting from an inherited one; agreement on on/off can:
 *   - deprecated alias OFF  -> every replacement must be explicitly OFF too
 *   - deprecated alias ON   -> a replacement, if set, must not be OFF
 * A deprecated alias that is ON with its replacement unset is tolerated: the
 * alias still works, and plugins remove it loudly ("rule not found").
 *
 * Core ESLint rules are out of scope: their replacements live in other
 * packages (@stylistic) that this config does not install.
 */

import path from 'node:path';

import { ESLint } from 'eslint';
import { beforeAll, describe, expect, it } from 'vitest';

const isOff = (value) =>
  (Array.isArray(value) ? value[0] : value) === 'off' ||
  (Array.isArray(value) ? value[0] : value) === 0;

const rootDir = path.join(import.meta.dirname, '..');
const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');

// Replacement names from either metadata shape: legacy `meta.replacedBy`
// (array of rule names) or `meta.deprecated.replacedBy[].rule.name`.
const replacementNames = (rule, namespace) => {
  const { meta = {} } = rule;
  const raw = Array.isArray(meta.replacedBy) ? meta.replacedBy : [];
  const fromDeprecated =
    raw.length === 0 && Array.isArray(meta.deprecated?.replacedBy)
      ? meta.deprecated.replacedBy
          // A replacement in another plugin has no resolvable name here.
          .filter((entry) => entry?.plugin === undefined)
          .map((entry) => entry?.rule?.name)
      : [];
  return [...raw, ...fromDeprecated]
    .filter((name) => typeof name === 'string')
    .map((name) =>
      // Already namespaced ('@typescript-eslint/x', 'perfectionist/x')
      name.includes('/') ? name : `${namespace}/${name}`,
    );
};

const replacementState = ({ replacementOff, replacementSet }) => {
  if (!replacementSet) {
    return 'unset';
  }
  return replacementOff ? 'off' : 'on';
};

describe('deprecated rule replacements', () => {
  let configs;
  let plugins;

  beforeAll(async () => {
    ({ default: configs } = await import(configPath));
    plugins = {};
    for (const config of configs) {
      Object.assign(plugins, config.plugins);
    }
  });

  const pairsFor = (config, index) => {
    const pairs = [];
    for (const ruleName of Object.keys(config.rules ?? {})) {
      const slash = ruleName.lastIndexOf('/');
      const namespace = ruleName.slice(0, slash);
      const rule = plugins[namespace]?.rules?.[ruleName.slice(slash + 1)];
      if (slash !== -1 && rule?.meta?.deprecated) {
        for (const replacement of replacementNames(rule, namespace)) {
          pairs.push({
            deprecated: ruleName,
            deprecatedOff: isOff(config.rules[ruleName]),
            index,
            replacement,
            replacementOff: isOff(config.rules[replacement]),
            replacementSet: config.rules[replacement] !== undefined,
          });
        }
      }
    }
    return pairs;
  };

  const findPairs = () =>
    configs.flatMap((config, index) => pairsFor(config, index));

  it('finds the html-eslint rename pair (the guard is not vacuous)', () => {
    const pairs = findPairs();

    expect(pairs).toContainEqual(
      expect.objectContaining({
        deprecated: '@html-eslint/no-extra-spacing-attrs',
        replacement: '@html-eslint/no-extra-spacing-tags',
      }),
    );
  });

  it('keeps every replacement of a deprecated plugin rule in agreement with it', () => {
    const disagreements = findPairs()
      .filter((pair) =>
        pair.deprecatedOff
          ? !pair.replacementOff
          : pair.replacementSet && pair.replacementOff,
      )
      .map(
        (pair) =>
          `config[${pair.index}]: ${pair.deprecated} is deprecated and ${pair.deprecatedOff ? 'off' : 'on'}, but its replacement ${pair.replacement} is ${replacementState(pair)}`,
      );

    expect(disagreements).toStrictEqual([]);
  });
});

describe('prettier-formatted HTML through the shipped config', () => {
  // Prettier writes a space before `/>` on void elements and puts it back if
  // removed, so the config must not error on it.
  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '  <head>',
    '    <meta charset="UTF-8" />',
    '    <title>Example</title>',
    '  </head>',
    '  <body></body>',
    '</html>',
    '',
  ].join('\n');

  let messages;

  beforeAll(async () => {
    const eslint = new ESLint({
      cwd: rootDir,
      overrideConfigFile: configPath,
    });
    const [result] = await eslint.lintText(html, {
      filePath: path.join(rootDir, 'prettier-void-tag.html'),
    });
    messages = result.messages;
  }, 120_000);

  it('does not report no-extra-spacing-tags on a self-closing void tag', () => {
    const spacing = messages.filter((message) =>
      message.ruleId?.startsWith('@html-eslint/no-extra-spacing'),
    );

    expect(spacing).toStrictEqual([]);
  });

  it('has zero errors', () => {
    const errors = messages.filter((message) => message.severity === 2);

    expect(errors).toStrictEqual([]);
  });
});
