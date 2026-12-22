/**
 * Regression guards for shared-config bugs found while cleaning lint debt in a
 * consumer repo (stylelint config rule names/patterns, triple-slash directives).
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import { format } from 'prettier';
import stylelint from 'stylelint';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import prettierConfig from '../configs/prettier-config/index.js';
import stylelintConfig from '../configs/stylelint-config/index.js';

const rootDir = path.join(import.meta.dirname, '..');

const lintCss = async (code) => {
  const { results } = await stylelint.lint({
    code,
    codeFilename: 'probe.css',
    config: stylelintConfig,
    configBasedir: rootDir,
  });
  return results[0];
};

const rulesFired = (result) => result.warnings.map((w) => w.rule);

describe('stylelint-config rule validity', () => {
  it('has no invalid options or unknown rules', async () => {
    const result = await lintCss(':root {\n  --color-bg: #fff;\n}\n');
    expect(result.invalidOptionWarnings).toStrictEqual([]);
    expect(result.warnings.map((w) => w.text).join('\n')).not.toMatch(
      /Unknown rule/u,
    );
  });

  it('accepts kebab-case custom properties', async () => {
    const result = await lintCss(
      ':root {\n  --color-bg: #fff;\n  --space-2: 8px;\n}\n',
    );
    expect(rulesFired(result)).not.toContain('custom-property-pattern');
  });

  it('rejects camelCase custom properties', async () => {
    const result = await lintCss(':root {\n  --colorBg: #fff;\n}\n');
    expect(rulesFired(result)).toContain('custom-property-pattern');
  });

  it.each([
    'transition: 150ms ease border-color;',
    'transition: border-color 0.15s ease;',
    'transition: opacity .2s ease, transform 0.3s ease;',
    'transition: none;',
    'transition: var(--transition-base);',
    'animation: spin 1s linear infinite;',
  ])('allows duration value: %s', async (declaration) => {
    const result = await lintCss(`.a {\n  ${declaration}\n}\n`);
    expect(rulesFired(result)).not.toContain(
      'declaration-property-value-allowed-list',
    );
  });

  it('rejects transitions with no explicit time unit', async () => {
    const result = await lintCss('.a {\n  transition: border-color ease;\n}\n');
    expect(rulesFired(result)).toContain(
      'declaration-property-value-allowed-list',
    );
  });

  it('enforces declaration-strict-value (plugin rule is registered)', async () => {
    const result = await lintCss('.a {\n  color: #f8fafc;\n}\n');
    expect(rulesFired(result)).toContain(
      'scale-unlimited/declaration-strict-value',
    );
  });
});

describe('agreement with Prettier', () => {
  it('accepts a long calc() the way Prettier wraps it', async () => {
    const code = await format(
      '.a {\n  width: calc((100% - var(--track-gaps) * var(--track-gap)) / var(--board-track-visible-count));\n}\n',
      { ...prettierConfig, parser: 'css' },
    );
    expect(code).toMatch(/\/\n/u);
    expect(rulesFired(await lintCss(code))).toStrictEqual([]);
  });
});

describe('GitHub Markdown', () => {
  const lintMarkdown = async (code) => {
    const eslint = new ESLint({
      cwd: rootDir,
      overrideConfigFile: join(rootDir, 'configs/eslint-config/index.js'),
    });
    const [result] = await eslint.lintText(code, { filePath: 'probe.md' });
    return result.messages.map((m) => `${m.line} ${m.ruleId}`);
  };

  it('accepts checkboxes and alerts', async () => {
    const code = '# Title\n\n- [ ] open\n- [x] done\n\n> [!NOTE]\n> Text\n';
    await expect(lintMarkdown(code)).resolves.toStrictEqual([]);
  }, 240_000);

  it('still reports a link label that is defined nowhere', async () => {
    await expect(
      lintMarkdown('# Title\n\nSee [the guide][missing].\n'),
    ).resolves.toStrictEqual(['3 markdown/no-missing-label-refs']);
  }, 240_000);
});

describe('spaced-comment and triple-slash directives', () => {
  const directive = '/// <reference types="vite/client" />\n';
  const temporaryDirectory = path.join(
    rootDir,
    `comment-rules-tmp-${randomBytes(6).toString('hex')}`,
  );
  const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');

  // Real files: type-aware TS parsing only works for files on disk inside the
  // repo tsconfig, so lintText on a virtual path yields a fatal parse error.
  const lintOnDisk = async (name, content, fix) => {
    const filePath = path.join(temporaryDirectory, name);
    writeFileSync(filePath, content, 'utf8');
    try {
      const eslint = new ESLint({
        cwd: rootDir,
        fix,
        overrideConfigFile: configPath,
      });
      const [result] = await eslint.lintFiles([filePath]);
      return result;
    } finally {
      rmSync(filePath, { force: true });
    }
  };

  beforeAll(() => {
    mkdirSync(temporaryDirectory, { recursive: true });
  });

  afterAll(() => {
    rmSync(temporaryDirectory, { force: true, recursive: true });
  });

  it('does not flag or autofix a triple-slash directive in a d.ts', async () => {
    const result = await lintOnDisk('env.d.ts', directive, true);
    expect(result.messages.filter((m) => m.fatal)).toStrictEqual([]);
    expect(result.output ?? directive).toBe(directive);
    expect(result.messages.map((m) => m.ruleId)).not.toContain(
      'spaced-comment',
    );
  }, 240_000);

  it('still flags a normal comment missing a space', async () => {
    const result = await lintOnDisk(
      'plain.ts',
      '//no space\nexport const plain = 1;\n',
      false,
    );
    expect(result.messages.map((m) => m.ruleId)).toContain('spaced-comment');
  }, 240_000);
});
