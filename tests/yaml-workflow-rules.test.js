/**
 * Regression guards for the 10.3.15 rollout, where yaml rules and a new
 * typescript-eslint rule turned idiomatic code red in consumer repos:
 *  - `workflow_dispatch:` (bare trigger key) hit yml/no-empty-mapping-value
 *  - yml/quotes preferred double quotes while Prettier writes single quotes
 *  - @typescript-eslint/strict-void-return flagged `http.createServer(app.callback())`
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import prettier from 'prettier';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import prettierConfig from '../configs/prettier-config/index.js';

import { CORE, warmUp } from './warm-up.js';

warmUp(CORE);

const rootDir = path.join(import.meta.dirname, '..');
const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');
const temporaryDirectory = path.join(
  rootDir,
  `yaml-rules-tmp-${randomBytes(6).toString('hex')}`,
);

const workflow = `name: ci
on:
  push:
  workflow_dispatch:
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - run: echo 'hello'
`;

const eslint = new ESLint({ cwd: rootDir, overrideConfigFile: configPath });

const lintYaml = async (relativePath, content) => {
  const filePath = path.join(temporaryDirectory, relativePath);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
  const [result] = await eslint.lintFiles([filePath]);
  return result.messages.filter((m) => m.ruleId?.startsWith('yml/'));
};

describe('yaml rules vs idiomatic workflow files', () => {
  beforeAll(() => {
    mkdirSync(temporaryDirectory, { recursive: true });
  });

  afterAll(() => {
    rmSync(temporaryDirectory, { force: true, recursive: true });
  });

  it.each(['.github/workflows/ci.yml', '.gitea/workflows/ci.yaml'])(
    'allows a bare trigger key in %s',
    async (relativePath) => {
      const messages = await lintYaml(relativePath, workflow);
      expect(messages.map((m) => m.ruleId)).not.toContain(
        'yml/no-empty-mapping-value',
      );
    },
    60_000,
  );

  it('still flags an empty mapping value in a non-workflow yaml', async () => {
    const messages = await lintYaml('config/app.yml', 'key:\nother: 1\n');
    expect(messages.map((m) => m.ruleId)).toContain(
      'yml/no-empty-mapping-value',
    );
  }, 60_000);

  it('accepts what Prettier writes: single-quoted strings are not flagged', async () => {
    const formatted = await prettier.format('name: "it works"\nstep: "a"\n', {
      ...prettierConfig,
      parser: 'yaml',
    });
    expect(formatted).toContain("'");
    const messages = await lintYaml('config/quoted.yml', formatted);
    expect(messages.map((m) => m.ruleId)).not.toContain('yml/quotes');
  }, 60_000);

  it('flags double-quoted strings (the Prettier-formatted form is single)', async () => {
    const messages = await lintYaml('config/dq.yml', 'name: "plain"\n');
    expect(messages.map((m) => m.ruleId)).toContain('yml/quotes');
  }, 60_000);
});

describe('typescript-eslint strict-void-return', () => {
  it('is off for TypeScript files', async () => {
    const config = await eslint.calculateConfigForFile(
      path.join(rootDir, 'probe.ts'),
    );
    const setting = config.rules['@typescript-eslint/strict-void-return'];
    const severity = Array.isArray(setting) ? setting[0] : setting;
    expect([0, 'off']).toContain(severity);
  }, 60_000);
});
