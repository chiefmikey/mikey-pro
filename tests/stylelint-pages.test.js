/**
 * Regression guards for two false findings in consumer projects: whole HTML
 * pages read as CSS, and keyword-only properties reported as hard-coded colours.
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

// The stylelint the config itself resolves. With the sub-packages installed, the
// root copy would parse with one postcss and check with another, which never
// happens in a consumer and makes rules misread style="" attributes.
const configRequire = createRequire(
  path.join(rootDir, 'configs', 'stylelint-config', 'index.js'),
);
const { default: stylelint } = await import(
  pathToFileURL(configRequire.resolve('stylelint'))
);

const page = `<!doctype html>
<html lang="en">
  <head>
    <style>
      :root {
        color-scheme: light;
      }
    </style>
  </head>
  <body>
    <p style="margin: 0; display: block">It's "quoted" text with a { brace</p>
  </body>
</html>
`;

const templatedPage = `<style>
  {% include "shared.css" %}
  .a { color: #fff; }
</style>
<p>It's here</p>
`;

// Outside this repo, as a consumer's page is outside the config's folder
let projectDir;

beforeAll(() => {
  projectDir = mkdtempSync(path.join(os.tmpdir(), 'mikey-pro-pages-'));
});

afterAll(() => {
  rmSync(projectDir, { force: true, recursive: true });
});

const rulesFired = async (name, code) => {
  const { results } = await stylelint.lint({
    code,
    codeFilename: path.join(projectDir, name),
    config: stylelintConfig,
    configBasedir: rootDir,
  });
  return results[0].warnings.map((warning) => warning.rule);
};

const fixFile = async (name, code) => {
  const file = path.join(projectDir, name);
  writeFileSync(file, code);
  const { results } = await stylelint.lint({
    config: stylelintConfig,
    configBasedir: rootDir,
    files: [file],
    fix: true,
  });
  return { output: readFileSync(file, 'utf8'), warnings: results[0].warnings };
};

const cssRule = (declaration) => `a {\n  ${declaration};\n}\n`;

describe('stylelint-config on web pages', () => {
  it.each(['terms.html', 'terms.htm'])(
    'finds nothing on a valid page: %s',
    async (name) => {
      await expect(rulesFired(name, page)).resolves.toStrictEqual([]);
    },
  );

  it('still reports a hard-coded colour in a style block', async () => {
    const code = page.replace('color-scheme: light;', 'color: #fff;');
    await expect(rulesFired('a.html', code)).resolves.toStrictEqual([
      strictValue,
    ]);
  });

  it('still reports a hard-coded colour in a style attribute', async () => {
    await expect(
      rulesFired('a.html', '<p style="color: #fff">x</p>\n'),
    ).resolves.toStrictEqual([strictValue]);
  });

  it('keeps stylesheet house style off pages but on stylesheets', async () => {
    const css = 'a {\n  top: 0;\n  bottom: 0 !important;\n}\n';
    await expect(
      rulesFired('a.html', `<style>\n${css}</style>\n`),
    ).resolves.toStrictEqual([]);
    await expect(rulesFired('a.css', css)).resolves.toStrictEqual(
      expect.arrayContaining([
        'declaration-no-important',
        'order/properties-alphabetical-order',
      ]),
    );
  });

  it('checks a server template it cannot parse, and --fix keeps it', async () => {
    const { output, warnings } = await fixFile('templated.html', templatedPage);
    expect(
      warnings.map((warning) => [warning.line, warning.rule]),
    ).toStrictEqual([[3, strictValue]]);
    expect(output).toBe(templatedPage);
  });

  it('still reports broken CSS on a page with a tag elsewhere', async () => {
    await expect(
      rulesFired(
        'a.html',
        '<p>{{ title }}</p>\n<style>\n  a { content: "x }\n</style>\n',
      ),
    ).resolves.toStrictEqual(['CssSyntaxError']);
  });

  it.each(['{{ accent }}', '{% if on %}red{% endif %}', '<?= $accent ?>'])(
    'accepts a colour filled in by a template and keeps it: %s',
    async (value) => {
      const code = `<p style="color: ${value}">x</p>\n`;
      const { output, warnings } = await fixFile('filled.html', code);
      expect(warnings).toStrictEqual([]);
      expect(output).toBe(code);
    },
  );

  it('still reports broken CSS on a page without template tags', async () => {
    await expect(
      rulesFired('a.html', '<style>\n  a { content: "x }\n</style>\n'),
    ).resolves.toStrictEqual(['CssSyntaxError']);
  });

  it('reads a Svelte component as markup', async () => {
    const code =
      "<p>It's here</p>\n\n<style>\n  a {\n    top: 0;\n  }\n</style>\n";
    await expect(rulesFired('a.svelte', code)).resolves.toStrictEqual([]);
  });
});

describe('stylelint-config strict values', () => {
  it.each([
    'color-scheme: light',
    'color-scheme: light dark',
    'print-color-adjust: exact',
    'forced-color-adjust: none',
    'color-interpolation: auto',
    'color: currentcolor',
    'border-color: unset',
    'outline-color: auto',
  ])('accepts keyword-only value: %s', async (declaration) => {
    await expect(
      rulesFired('a.css', cssRule(declaration)),
    ).resolves.toStrictEqual([]);
  });

  it.each(['color: #fff', 'background-color: red', 'z-index: 3'])(
    'reports hard-coded value: %s',
    async (declaration) => {
      await expect(
        rulesFired('a.css', cssRule(declaration)),
      ).resolves.toContain(strictValue);
    },
  );
});
