/**
 * Single-file components and pages go through the shipped config, which reads
 * them with the copy of postcss-html in configs/stylelint-config.
 */

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import stylelintConfig from '../configs/stylelint-config/index.js';

const rootDir = path.join(import.meta.dirname, '..');
const strictValue = 'scale-unlimited/declaration-strict-value';

// The stylelint the config itself resolves, as in a consumer
const configRequire = createRequire(
  path.join(rootDir, 'configs', 'stylelint-config', 'index.js'),
);
const { default: stylelint } = await import(
  pathToFileURL(configRequire.resolve('stylelint'))
);

let projectDir;

beforeAll(() => {
  projectDir = mkdtempSync(path.join(os.tmpdir(), 'mikey-pro-components-'));
});

afterAll(() => {
  rmSync(projectDir, { force: true, recursive: true });
});

const lint = async (name, lines) => {
  const { results } = await stylelint.lint({
    code: `${lines.join('\n')}\n`,
    codeFilename: path.join(projectDir, name),
    config: stylelintConfig,
    configBasedir: rootDir,
  });
  return results[0].warnings.map(({ column, line, rule }) => [
    line,
    column,
    rule,
  ]);
};

describe('Vue components', () => {
  it('accepts v-bind() and the scoped-style selectors', async () => {
    await expect(
      lint('Card.vue', [
        '<template>',
        '  <p class="a">{{ text }}</p>',
        '</template>',
        '',
        '<style scoped>',
        '.a {',
        '  color: v-bind(colour);',
        '  width: v-bind("size.width");',
        '}',
        '',
        '.a :deep(.b) {',
        '  color: inherit;',
        '}',
        '',
        ':slotted(.c) {',
        '  color: inherit;',
        '}',
        '',
        ':global(.d) {',
        '  color: inherit;',
        '}',
        '',
        '::v-deep(.e) {',
        '  color: inherit;',
        '}',
        '</style>',
      ]),
    ).resolves.toStrictEqual([]);
  });

  it('reports at the place in the component', async () => {
    await expect(
      lint('Card.vue', [
        '<template>',
        '  <p style="color: #fff">x</p>',
        '</template>',
        '',
        '<style scoped>',
        '.a :unknown(.b) {',
        '  color: #fff;',
        '}',
        '</style>',
      ]),
    ).resolves.toStrictEqual([
      [2, 13, strictValue],
      [7, 3, strictValue],
      [6, 4, 'selector-pseudo-class-no-unknown'],
    ]);
  });

  it('reads a lang="scss" block as SCSS', async () => {
    await expect(
      lint('Card.vue', [
        '<style lang="scss">',
        '// a line comment is only SCSS',
        '$gap: 1rem;',
        '',
        '.a {',
        '  .b {',
        '    color: #fff;',
        '    margin: $gap;',
        '  }',
        '}',
        '</style>',
      ]),
    ).resolves.toStrictEqual([[7, 5, strictValue]]);
  });
});

describe('Svelte components', () => {
  it('reads braces in markup and reports in the style block', async () => {
    await expect(
      lint('Card.svelte', [
        '<script>',
        "  let colour = '<style>';",
        '</script>',
        '',
        '<textarea />',
        '<p style={colour} title="It\'s {colour}">{colour}</p>',
        '',
        '<style>',
        '  .a {',
        '    color: #fff;',
        '  }',
        '</style>',
      ]),
    ).resolves.toStrictEqual([[10, 5, strictValue]]);
  });
});

const fixablePage = (property) =>
  `<p>It's "here"</p>\n<style>\n  a {\n    ${property}: normal;\n  }\n</style>\n`;

describe('pages', () => {
  it('reports inside both kinds of quoted style attribute', async () => {
    await expect(
      lint('a.html', [
        '<p style="color: #fff">x</p>',
        "<p style='color: #fff'>x</p>",
      ]),
    ).resolves.toStrictEqual([
      [1, 11, strictValue],
      [2, 11, strictValue],
    ]);
  });

  it('finds style blocks after a self-closing tag and inside SVG', async () => {
    const block = ['<style>', '  a { color: #fff; }', '</style>'];
    await expect(
      lint('a.html', [
        '<title />',
        ...block,
        '<svg>',
        '  <style />',
        ...block,
        '</svg>',
      ]),
    ).resolves.toStrictEqual([
      [3, 7, strictValue],
      [8, 7, strictValue],
    ]);
  });

  it('fixes a plain page and leaves its markup alone', async () => {
    const file = path.join(projectDir, 'fix.html');
    writeFileSync(file, fixablePage('word-wrap'));
    await stylelint.lint({
      config: stylelintConfig,
      configBasedir: rootDir,
      files: [file],
      fix: true,
    });
    expect(readFileSync(file, 'utf8')).toBe(fixablePage('overflow-wrap'));
  });

  it('keeps a templated page and reports its hard-coded colour', async () => {
    await expect(
      lint('a.html', [
        '<p style="color: {{ accent }}">{{ text }}</p>',
        '<style>',
        '  {% include "shared.css" %}',
        '  .a { color: #fff; }',
        '</style>',
      ]),
    ).resolves.toStrictEqual([[4, 8, strictValue]]);
  });
});
