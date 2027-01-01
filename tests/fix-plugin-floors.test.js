// Older releases of two plugins have fixes that write code which does not parse.
// The declared floors keep them out of a consumer's install, and these samples
// fail on a checkout that still has one.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { ESLint } from 'eslint';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';

import { staleDependencies } from '../scripts/stale-dependencies.mjs';
import { CORE, warmUp } from './warm-up.js';

warmUp(CORE);

const semver = createRequire(import.meta.url)('semver');
const root = path.join(import.meta.dirname, '..');

// A Jest project, under the root so its tsconfig takes the samples.
const project = mkdtempSync(path.join(root, 'fix-floors-tmp-'));
writeFileSync(
  path.join(project, 'package.json'),
  JSON.stringify({ devDependencies: { jest: '*' } }),
);
afterAll(() => {
  rmSync(project, { force: true, recursive: true });
});

const fix = async (name, code) => {
  const filePath = path.join(project, name);
  writeFileSync(filePath, code);
  const eslint = new ESLint({
    cwd: root,
    fix: true,
    ignore: false,
    overrideConfigFile: path.join(root, 'configs/eslint-config/index.js'),
  });
  const [{ output }] = await eslint.lintFiles([filePath]);
  return output;
};

const parses = (code) =>
  ts.createSourceFile('a.ts', code, ts.ScriptTarget.Latest, false)
    .parseDiagnostics.length === 0;

describe('fixes of the oldest plugins a consumer can install', () => {
  it('merges a type import into a default import', async () => {
    const output = await fix(
      'sample.ts',
      [
        `import type { AppleProfile } from 'next-auth/providers/apple';`,
        `import Apple from 'next-auth/providers/apple';`,
        ``,
        `export const provider = (profile: AppleProfile) => Apple({ profile });`,
        ``,
      ].join('\n'),
    );

    expect(output).toContain('import Apple, { type AppleProfile }');
    expect(parses(output)).toBe(true);
  });

  it('spies on a property of a cast mock', async () => {
    const output = await fix(
      'sample.test.ts',
      [
        `const mockSql = jest.fn();`,
        `(mockSql as any).end = jest.fn().mockResolvedValue(undefined);`,
        ``,
        `export { mockSql };`,
        ``,
      ].join('\n'),
    );

    expect(output).toContain(".spyOn(mockSql as any, 'end')");
    expect(parses(output)).toBe(true);
  });

  it.each(['configs', 'configs/eslint-config'])(
    'keeps the broken releases out of %s',
    (directory) => {
      const { dependencies } = JSON.parse(
        readFileSync(path.join(root, directory, 'package.json'), 'utf8'),
      );
      const floor = (name) => semver.minVersion(dependencies[name]).version;

      expect(semver.gte(floor('eslint-plugin-import-x'), '4.20.4')).toBe(true);
      expect(semver.gte(floor('eslint-plugin-jest'), '29.18.2')).toBe(true);
    },
  );

  it('runs on an install that meets them', () => {
    expect(
      staleDependencies(path.join(root, 'configs/eslint-config')),
    ).toStrictEqual([]);
  });
});
