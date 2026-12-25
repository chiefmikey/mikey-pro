/**
 * jest-dom ESLint 10 compatibility guard (10.3.16)
 *
 * eslint-plugin-jest-dom 5.5.0 calls context.getSourceCode(), which ESLint 10
 * removed, so linting any React test that touches a jest-dom matcher crashed
 * with `TypeError: context.getSourceCode is not a function` (seen on
 * `.not.toHaveAttribute(...)` in consumers that kept a 5.5.0 lockfile pin).
 * The plugin fixed it in 5.12.0, so the dependency floor must not allow older.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

import { CORE, warmUp } from './warm-up.js';

warmUp(CORE);

const rootDir = path.join(import.meta.dirname, '..');
const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');
const require = createRequire(import.meta.url);

const FLOOR = [5, 12, 0];
const atLeastFloor = (version) => {
  const parts = version.split('.').map(Number);
  for (let index = 0; index < 3; index++) {
    if (parts[index] !== FLOOR[index]) {
      return parts[index] > FLOOR[index];
    }
  }
  return true;
};

describe('eslint-plugin-jest-dom with ESLint 10', () => {
  it('declares a floor of 5.12.0 or newer in every package that depends on it', () => {
    const manifests = [
      'configs/package.json',
      'configs/eslint-config/package.json',
      'configs/eslint-config-react/package.json',
    ];
    for (const manifest of manifests) {
      const range = JSON.parse(
        readFileSync(path.join(rootDir, manifest), 'utf8'),
      ).dependencies['eslint-plugin-jest-dom'];

      expect(
        atLeastFloor(range.replace(/^\D*/u, '')),
        `${manifest}: ${range}`,
      ).toBe(true);
    }
  });

  it('installed plugin is new enough', () => {
    const { version } = require('eslint-plugin-jest-dom/package.json');

    expect(atLeastFloor(version), version).toBe(true);
  });

  it('lints a React test using jest-dom matchers without crashing', async () => {
    const eslint = new ESLint({
      cwd: rootDir,
      overrideConfigFile: configPath,
    });
    const code = [
      "import { screen } from '@testing-library/react';",
      "import { expect, it } from 'vitest';",
      '',
      "it('checks attributes', () => {",
      "  const el = screen.getByText('x');",
      "  expect(el).toHaveAttribute('aria-current', 'page');",
      "  expect(el).not.toHaveAttribute('aria-current');",
      "  expect(el.getAttribute('class')).toBe('a');",
      "  expect(el.className).toBe('a');",
      "  expect(el.textContent).toBe('x');",
      '});',
      '',
    ].join('\n');
    const [result] = await eslint.lintText(code, {
      filePath: path.join(rootDir, 'tests', 'virtual-jest-dom.test.jsx'),
    });
    const fatal = result.messages.filter(
      (m) => m.fatal || /getSourceCode|TypeError/u.test(m.message),
    );

    expect(fatal).toEqual([]);
  });
});
