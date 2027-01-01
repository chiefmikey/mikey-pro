// Overrides for file types that are not JavaScript or TypeScript
import html from '@html-eslint/eslint-plugin';
import htmlParser from '@html-eslint/parser';
import jsoncPlugin from 'eslint-plugin-jsonc';
import tomlPlugin from 'eslint-plugin-toml';
import {
  meta as jsoncMeta,
  name as jsoncName,
  parseForESLint as jsoncParseForESLint,
} from 'jsonc-eslint-parser';
import {
  meta as tomlMeta,
  name as tomlName,
  parseForESLint as tomlParseForESLint,
} from 'toml-eslint-parser';
import {
  meta as yamlMeta,
  name as yamlName,
  parseForESLint as yamlParseForESLint,
} from 'yaml-eslint-parser';

import { stylesheetParser } from './stylesheetParser.js';

// Flat-config parser objects, assembled from the parsers' named exports.
const jsoncParser = {
  meta: jsoncMeta,
  name: jsoncName,
  parseForESLint: jsoncParseForESLint,
};
const tomlParser = {
  meta: tomlMeta,
  name: tomlName,
  parseForESLint: tomlParseForESLint,
};
const yamlParser = {
  meta: yamlMeta,
  name: yamlName,
  parseForESLint: yamlParseForESLint,
};

// Merges the rules of several flat-config entries into one rules object.
const mergeRules = (configs) => {
  const rules = {};
  for (const config of configs) {
    Object.assign(rules, config.rules);
  }
  return rules;
};

// CSS files
export const css = {
  files: ['**/*.css'],
  languageOptions: { parser: stylesheetParser },
  rules: {
    'prettier/prettier': ['warn', { parser: 'css' }],
  },
};

// SCSS files
export const scss = {
  files: ['**/*.scss'],
  languageOptions: { parser: stylesheetParser },
  rules: {
    'prettier/prettier': ['warn', { parser: 'scss' }],
  },
};

// Less files
export const less = {
  files: ['**/*.less'],
  languageOptions: { parser: stylesheetParser },
  rules: {
    'prettier/prettier': ['warn', { parser: 'less' }],
  },
};

// YAML files
export const yaml = {
  files: ['**/*.yaml', '**/*.yml'],
  languageOptions: {
    parser: yamlParser,
  },
  rules: {
    'yml/block-mapping': 'error',
    'yml/block-mapping-question-indicator-newline': 'error',
    'yml/block-sequence': 'error',
    'yml/block-sequence-hyphen-indicator-newline': 'error',
    'yml/flow-mapping-curly-newline': 'error',
    'yml/flow-mapping-curly-spacing': 'error',
    'yml/flow-sequence-bracket-newline': 'error',
    'yml/flow-sequence-bracket-spacing': 'error',
    'yml/indent': ['error', 2],
    'yml/key-spacing': 'error',
    'yml/no-empty-document': 'error',
    'yml/no-empty-key': 'error',
    'yml/no-empty-mapping-value': 'error',
    'yml/no-empty-sequence-entry': 'error',
    'yml/no-irregular-whitespace': 'error',
    'yml/no-tab-indent': 'error',
    // Must agree with the shared Prettier config (`singleQuote: true`), which
    // the pre-commit formatter applies to YAML too. `prefer: 'double'` made
    // every quoted workflow string a warning that the formatter re-created.
    'yml/quotes': ['warn', { avoidEscape: true, prefer: 'single' }],
    'yml/require-string-key': 'error',
  },
};

// CI workflow files (GitHub Actions / Gitea Actions). A bare trigger key such
// as `workflow_dispatch:` (null value) is the documented idiom, so the
// empty-mapping-value rule must not flag it.
export const yamlWorkflows = {
  files: [
    '**/.github/workflows/*.{yaml,yml}',
    '**/.gitea/workflows/*.{yaml,yml}',
  ],
  rules: {
    'yml/no-empty-mapping-value': 'off',
  },
};

// TOML files
export const toml = {
  files: ['**/*.toml'],
  languageOptions: {
    parser: tomlParser,
  },
  rules: {
    ...mergeRules(tomlPlugin.configs['flat/recommended']),
    'prettier/prettier': 'off',
  },
};

// Markdown files — uses @eslint/markdown language plugin
export const md = {
  files: ['**/*.md'],
  // GFM, what GitHub renders: commonmark reads a `- [x]` task list item and
  // text across table cells as label references.
  language: 'markdown/gfm',
  // Else `enforced_by: [lint]` in YAML frontmatter is a label reference.
  languageOptions: { frontmatter: 'yaml' },
  rules: {
    'markdown/fenced-code-language': 'error',
    'markdown/heading-increment': 'error',
    'markdown/no-duplicate-headings': 'error',
    'markdown/no-empty-links': 'error',
    'markdown/no-html': 'off',
    'markdown/no-invalid-label-refs': 'error',
    // GitHub alerts (`> [!NOTE]`) look like link labels too
    'markdown/no-missing-label-refs': [
      'error',
      {
        allowLabels: ['!CAUTION', '!IMPORTANT', '!NOTE', '!TIP', '!WARNING'],
      },
    ],
  },
};

// Package.json files
export const packageJson = {
  files: ['**/package.json'],
  languageOptions: {
    parser: jsoncParser,
  },
  rules: {
    ...mergeRules(jsoncPlugin.configs['flat/recommended-with-json']),
    // As npm writes it; `json` would join the short arrays
    'prettier/prettier': ['warn', { parser: 'json-stringify' }],
  },
  settings: {
    'json/package-json-sort-order': [
      'name',
      'version',
      'description',
      'private',
      'main',
      'type',
      'types',
      'typings',
      'browser',
      'engines',
      'scripts',
      'husky',
      'dependencies',
      'devDependencies',
      'peerDependencies',
      'files',
      'bin',
      'productName',
      'homepage',
      'repository',
      'bugs',
      'license',
      'keywords',
      'author',
      'contributors',
      'funding',
    ],
  },
};

// HTML files
export const htmlConfig = {
  files: ['**/*.html'],
  languageOptions: {
    parser: htmlParser,
  },
  rules: {
    ...html.configs['flat/recommended'].rules,
    '@html-eslint/element-newline': 'off',
    '@html-eslint/indent': 'off',
    '@html-eslint/no-extra-spacing-attrs': 'off',
    '@html-eslint/no-extra-spacing-tags': 'off',
    '@html-eslint/require-closing-tags': 'off',
    'prettier/prettier': ['warn', { parser: 'html' }],
    'spaced-comment': 'off',
    strict: 'off',
  },
};

// JSONC files
export const jsonc = {
  files: [
    '**/*.jsonc',
    '**/.babelrc',
    '**/.eslintrc',
    '**/.prettierrc',
    '**/.stylelintrc',
  ],
  languageOptions: {
    parser: jsoncParser,
  },
  rules: {
    ...mergeRules(jsoncPlugin.configs['flat/recommended-with-jsonc']),
    'prettier/prettier': ['warn', { parser: 'json' }],
  },
};

// JSON5 files
export const json5 = {
  files: ['**/*.json5'],
  languageOptions: {
    parser: jsoncParser,
  },
  rules: {
    ...mergeRules(jsoncPlugin.configs['flat/recommended-with-json5']),
    'prettier/prettier': ['warn', { parser: 'json5' }],
  },
};
