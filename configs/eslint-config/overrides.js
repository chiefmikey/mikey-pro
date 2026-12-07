// Modern overrides for different file types and frameworks
import markdown from '@eslint/markdown';
import html from '@html-eslint/eslint-plugin';
import htmlParser from '@html-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import cypress from 'eslint-plugin-cypress';
import importX from 'eslint-plugin-import-x';
import jest from 'eslint-plugin-jest';
import jestDom from 'eslint-plugin-jest-dom';
import jsoncPlugin from 'eslint-plugin-jsonc';
import testingLibrary from 'eslint-plugin-testing-library';
import tomlPlugin from 'eslint-plugin-toml';
import * as jsoncParser from 'jsonc-eslint-parser';
import * as tomlParser from 'toml-eslint-parser';
import * as yamlParser from 'yaml-eslint-parser';

import { detectJestGlobals } from './jest-global-package.js';

// Computed once at module load from the consumer's nearest package.json
const { declaresJestGlobals, globalPackage: jestGlobalPackage } =
  detectJestGlobals();

// Vitest projects get the jest plugin's correctness rules only. Since 10.3.14
// Vitest tests are recognised by eslint-plugin-jest, so its opinionated Jest
// style rules (padding, hook, assertion-count, title style) fired on them:
// 18,604 new errors on one real Vitest repo, none a defect. Jest projects keep
// the full ruleset.
//
// Deliberately NOT kept, although they read as correctness rules, because they
// misfire on Vitest idioms (measured on a real Vitest repo, all hits false):
//  - jest/no-standalone-expect: does not know Vitest's `it.skipIf(cond)(...)`
//    / `it.runIf(cond)(...)` modifiers, and flags the intentional
//    `afterEach(() => expect(fetchSpy).not.toHaveBeenCalled())` guard. An
//    expect() outside a test throws when it runs in Vitest, so a real mistake
//    still fails loudly.
//  - jest/valid-describe-callback: rejects Vitest's
//    `describe(name, { timeout }, fn)` options-object signature.
const VITEST_KEPT_JEST_RULES = new Set([
  'jest/no-done-callback',
  'jest/no-export',
  'jest/no-focused-tests',
  'jest/no-identical-title',
  'jest/no-jasmine-globals',
  'jest/no-mocks-import',
  'jest/no-test-prefixes',
  'jest/no-test-return-statement',
  'jest/valid-expect',
  'jest/valid-expect-in-promise',
]);
const vitestRelaxedJestRules =
  jestGlobalPackage === 'vitest'
    ? Object.fromEntries(
        Object.keys(jest.configs['flat/all'].rules)
          .filter((name) => !VITEST_KEPT_JEST_RULES.has(name))
          .map((name) => [name, 'off']),
      )
    : {};

// Vitest's expect(value, message) takes a second argument (the failure message);
// Jest's does not. jest/valid-expect defaults to maxArgs 1 and would reject it.
const jestValidExpect = [
  'error',
  { maxArgs: jestGlobalPackage === 'vitest' ? 2 : 1 },
];

// Testing Library and jest-dom rules for test files: correctness rules only.
// Test files include .tsx since 10.3.6, so React component tests got both
// plugins' full opinionated sets: 548 errors on one real repo that had 36 on
// 10.3.4, 54 on another that had 0, nearly all style. Rules not listed here are
// not enabled. Applies to Jest and Vitest alike (neither plugin cares which).
const testingLibraryRules = {
  // Kept: each catches a test that passes or hangs for the wrong reason.
  // An un-awaited findBy*/waitFor/etc. asserts on a Promise, not the DOM.
  'testing-library/await-async-queries': 'error',
  'testing-library/await-async-utils': 'error',
  // Awaiting a sync getBy*/queryBy* is a misunderstanding of the API.
  'testing-library/no-await-sync-queries': 'error',
  // Debug helpers are a local-dev habit, not a defect worth failing CI over.
  'testing-library/no-debugging-utils': 'off',
  // Importing @testing-library/dom in a React/Vue test bypasses the adapter's
  // act() and auto-cleanup wiring.
  'testing-library/no-dom-import': 'error',
  // Off: pure style / preference, or wrong for valid setups.
  // Wrong whenever auto-cleanup is not active (Vitest without globals: true, or
  // a setup file that registers cleanup itself): removing the call leaks DOM.
  'testing-library/no-manual-cleanup': 'off',

  // render() in beforeEach is a normal, correct way to share setup.
  'testing-library/no-render-in-lifecycle': 'off',
  // Wrapping RTL utilities in act() double-wraps and floods act() warnings.
  'testing-library/no-unnecessary-act': 'error',
  // Several assertions on the same value in one waitFor retry together and
  // report only the last failure, hiding which one broke. (Its autofix moves
  // the later assertions out of the waitFor.)
  'testing-library/no-wait-for-multiple-assertions': 'error',
  'testing-library/prefer-explicit-assert': 'off',
  'testing-library/prefer-find-by': 'off',
  // A getBy* used for absence still fails the test loudly; only the message
  // is worse.
  'testing-library/prefer-presence-queries': 'off',
  'testing-library/prefer-query-by-disappearance': 'off',
  'testing-library/prefer-screen-queries': 'off',
  'testing-library/render-result-naming-convention': 'off',
};

// jest-dom: every rule here is a "use the nicer matcher" preference, and their
// autofixes rewrite assertions (e.g. getAttribute() -> toHaveAttribute()), none
// can hide a failing test. All off.
const jestDomRules = {
  'jest-dom/prefer-checked': 'off',
  'jest-dom/prefer-enabled-disabled': 'off',
  'jest-dom/prefer-focus': 'off',
  'jest-dom/prefer-in-document': 'off',
  'jest-dom/prefer-required': 'off',
  'jest-dom/prefer-to-have-attribute': 'off',
  'jest-dom/prefer-to-have-class': 'off',
  'jest-dom/prefer-to-have-style': 'off',
  'jest-dom/prefer-to-have-text-content': 'off',
  'jest-dom/prefer-to-have-value': 'off',
};

// TypeScript configuration
export const ts = {
  files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
  languageOptions: {
    ecmaVersion: 'latest',
    parser: tsParser,
    parserOptions: {
      ecmaFeatures: { jsx: true },
      extraFileExtensions: ['.vue', '.svelte'],
      project: true,
      tsconfigRootDir: process.cwd(),
    },
    sourceType: 'module',
  },
  rules: {
    // TypeScript-specific rules
    ...tsPlugin.configs.all.rules,
    ...tsPlugin.configs['recommended-requiring-type-checking'].rules,
    ...importX.flatConfigs.typescript.rules,

    // Override some rules for better developer experience
    '@typescript-eslint/class-methods-use-this': 'off',
    '@typescript-eslint/consistent-generic-constructors': [
      'error',
      'constructor',
    ],
    '@typescript-eslint/consistent-indexed-object-style': ['error', 'record'],
    '@typescript-eslint/consistent-type-assertions': [
      'error',
      { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' },
    ],
    '@typescript-eslint/consistent-type-exports': [
      'error',
      { fixMixedExportsWithInlineTypeSpecifier: true },
    ],
    '@typescript-eslint/consistent-type-imports': [
      'error',
      {
        disallowTypeAnnotations: false,
        fixStyle: 'separate-type-imports',
        prefer: 'type-imports',
      },
    ],
    '@typescript-eslint/explicit-function-return-type': [
      'warn',
      { allowExpressions: true, allowTypedFunctionExpressions: true },
    ],
    '@typescript-eslint/explicit-member-accessibility': [
      'warn',
      {
        accessibility: 'explicit',
        overrides: {
          accessors: 'explicit',
          constructors: 'no-public',
          methods: 'explicit',
          parameterProperties: 'explicit',
          properties: 'off',
        },
      },
    ],
    '@typescript-eslint/init-declarations': 'off',
    '@typescript-eslint/max-params': 'off',
    '@typescript-eslint/member-ordering': [
      'warn',
      {
        default: [
          'public-static-field',
          'public-static-method',
          'protected-static-field',
          'protected-static-method',
          'private-static-field',
          'private-static-method',
          'public-instance-field',
          'protected-instance-field',
          'private-instance-field',
          'public-constructor',
          'protected-constructor',
          'private-constructor',
          'public-instance-method',
          'protected-instance-method',
          'private-instance-method',
        ],
      },
    ],
    '@typescript-eslint/method-signature-style': ['error', 'property'],
    '@typescript-eslint/naming-convention': [
      'error',
      { format: ['PascalCase'], selector: ['typeLike'] },
      { format: ['PascalCase'], prefix: ['T'], selector: ['typeParameter'] },
      {
        custom: {
          match: false,
          regex: '^I[A-Z]',
        },
        format: ['PascalCase'],
        selector: ['interface'],
      },
    ],
    '@typescript-eslint/no-confusing-void-expression': [
      'error',
      { ignoreArrowShorthand: true },
    ],
    '@typescript-eslint/no-explicit-any': 'warn',
    '@typescript-eslint/no-extraneous-class': [
      'warn',
      {
        allowConstructorOnly: false,
        allowEmpty: true,
        allowStaticOnly: false,
        allowWithDecorator: false,
      },
    ],
    '@typescript-eslint/no-floating-promises': 'error',
    '@typescript-eslint/no-for-in-array': 'error',
    '@typescript-eslint/no-import-type-side-effects': 'error',
    '@typescript-eslint/no-inferrable-types': 'off',
    // Disabled: calls sourceCode.getJSDocComment() which was removed in ESLint 10.
    // The rule was deprecated in @typescript-eslint v7 in favor of no-this-alias.
    '@typescript-eslint/no-invalid-this': 'off',
    '@typescript-eslint/no-magic-numbers': 'off',
    '@typescript-eslint/no-misused-promises': [
      'error',
      { checksVoidReturn: false },
    ],
    '@typescript-eslint/no-non-null-asserted-nullish-coalescing': 'error',
    '@typescript-eslint/no-redundant-type-constituents': 'error',
    '@typescript-eslint/no-unnecessary-boolean-literal-compare': 'error',
    '@typescript-eslint/no-unnecessary-condition': 'off',
    '@typescript-eslint/no-unnecessary-qualifier': 'error',
    '@typescript-eslint/no-unnecessary-type-arguments': 'error',
    '@typescript-eslint/no-unnecessary-type-constraint': 'error',
    '@typescript-eslint/no-unsafe-argument': 'error',
    '@typescript-eslint/no-unsafe-declaration-merging': 'error',
    '@typescript-eslint/no-unsafe-enum-comparison': 'error',
    '@typescript-eslint/no-unsafe-member-access': 'error',
    '@typescript-eslint/no-unsafe-unary-minus': 'error',
    '@typescript-eslint/parameter-properties': [
      'error',
      { prefer: 'parameter-property' },
    ],
    '@typescript-eslint/prefer-enum-initializers': 'error',
    '@typescript-eslint/prefer-find': 'error',
    '@typescript-eslint/prefer-includes': 'error',
    '@typescript-eslint/prefer-literal-enum-member': 'error',
    '@typescript-eslint/prefer-nullish-coalescing': 'off',
    '@typescript-eslint/prefer-optional-chain': [
      'error',
      {
        checkAny: true,
        checkBigInt: true,
        checkBoolean: true,
        checkNumber: true,
        checkString: true,
        checkUnknown: true,
      },
    ],
    '@typescript-eslint/prefer-readonly': 'off',
    '@typescript-eslint/prefer-readonly-parameter-types': 'off',
    '@typescript-eslint/prefer-reduce-type-parameter': 'error',
    '@typescript-eslint/prefer-regexp-exec': 'error',
    '@typescript-eslint/prefer-return-this-type': 'error',
    '@typescript-eslint/prefer-string-starts-ends-with': 'error',
    '@typescript-eslint/prefer-ts-expect-error': 'error',
    '@typescript-eslint/promise-function-async': 'off',
    '@typescript-eslint/require-array-sort-compare': [
      'error',
      { ignoreStringArrays: true },
    ],
    '@typescript-eslint/sort-type-constituents': 'error',
    '@typescript-eslint/strict-boolean-expressions': [
      'error',
      {
        allowNullableObject: false,
        allowNumber: false,
        allowString: false,
      },
    ],
    '@typescript-eslint/switch-exhaustiveness-check': 'error',
    '@typescript-eslint/unbound-method': 'off',
    '@typescript-eslint/use-unknown-in-catch-callback-variable': 'off',
    // Override base config's babel parser for TypeScript files
    'prettier/prettier': [
      'warn',
      {
        endOfLine: 'lf',
        parser: 'typescript',
        singleQuote: true,
        trailingComma: 'all',
      },
    ],
  },
  settings: {
    'import-x/parsers': {
      '@typescript-eslint/parser': ['.ts', '.tsx', '.mts', '.cts', '.d.ts'],
    },
    'import-x/resolver': {
      typescript: { alwaysTryTypes: true },
    },
  },
};

// CSS files
export const css = {
  files: ['**/*.css'],
  rules: {
    'prettier/prettier': ['warn', { parser: 'css' }],
  },
};

// SCSS files
export const scss = {
  files: ['**/*.scss'],
  rules: {
    'prettier/prettier': ['warn', { parser: 'scss' }],
  },
};

// Less files
export const less = {
  files: ['**/*.less'],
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
    'yml/quotes': ['warn', { avoidEscape: true, prefer: 'double' }],
    'yml/require-string-key': 'error',
  },
};

// TOML files
export const toml = {
  files: ['**/*.toml'],
  languageOptions: {
    parser: tomlParser,
  },
  rules: {
    ...tomlPlugin.configs['flat/recommended'].reduce(
      (accumulator, config) => ({ ...accumulator, ...config.rules }),
      {},
    ),
    'prettier/prettier': 'off',
  },
};

// Markdown files — uses @eslint/markdown language plugin
export const md = {
  files: ['**/*.md'],
  language: 'markdown/commonmark',
  rules: {
    'markdown/fenced-code-language': 'error',
    'markdown/heading-increment': 'error',
    'markdown/no-duplicate-headings': 'error',
    'markdown/no-empty-links': 'error',
    'markdown/no-html': 'off',
    'markdown/no-invalid-label-refs': 'error',
    'markdown/no-missing-label-refs': 'error',
  },
};

// Package.json files
export const packageJson = {
  files: ['**/package.json'],
  languageOptions: {
    parser: jsoncParser,
  },
  rules: {
    ...jsoncPlugin.configs['flat/recommended-with-json'].reduce(
      (accumulator, config) => ({ ...accumulator, ...config.rules }),
      {},
    ),
    'prettier/prettier': ['warn', { parser: 'json' }],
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
    ...jsoncPlugin.configs['flat/recommended-with-jsonc'].reduce(
      (accumulator, config) => ({ ...accumulator, ...config.rules }),
      {},
    ),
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
    ...jsoncPlugin.configs['flat/recommended-with-json5'].reduce(
      (accumulator, config) => ({ ...accumulator, ...config.rules }),
      {},
    ),
    'prettier/prettier': ['warn', { parser: 'json5' }],
  },
};

// Jest JavaScript files
export const jestJs = {
  files: [
    '**/*.{test,spec}.{js,jsx,mjs,cjs}',
    '**/__tests__/**/*.{js,jsx,mjs,cjs}',
    '**/__mocks__/**/*.{js,jsx,mjs,cjs}',
  ],
  languageOptions: {
    globals: { jest: true },
  },
  rules: {
    ...jest.configs['flat/all'].rules,
    ...jestDomRules,
    // Disable rules requiring TypeScript type checking (not available in JS files)
    'jest/no-error-equal': 'off',
    'jest/no-unnecessary-assertion': 'off',
    // The autofix always imports from '@jest/globals' regardless of globalPackage,
    // so only enable it when the project declares that package (else it injects
    // a broken or undeclared import into Vitest-globals / plain-jest repos).
    'jest/prefer-importing-jest-globals': declaresJestGlobals ? 'error' : 'off',
    'jest/prefer-spy-on': 'warn',
    'jest/require-top-level-describe': 'error',
    'jest/unbound-method': 'off',
    'jest/valid-expect': jestValidExpect,
    ...vitestRelaxedJestRules,
    'jest/valid-expect-with-promise': 'off',
    ...testingLibraryRules,
    'unicorn/no-array-callback-reference': 'off',
    'unicorn/prevent-abbreviations': ['warn', { ignore: [/e2e/] }],
  },
  settings: {
    jest: {
      // Recognize `import { describe, it, expect } from '<pkg>'` as test globals.
      // Detected per consumer project ('@jest/globals' or 'vitest'); never hardcode.
      globalPackage: jestGlobalPackage,
    },
  },
};

// Jest TypeScript files
export const jestTs = {
  files: [
    '**/*.{test,spec}.{ts,tsx,mts,cts}',
    '**/__tests__/**/*.{ts,tsx,mts,cts}',
    '**/__mocks__/**/*.{ts,tsx,mts,cts}',
  ],
  languageOptions: {
    globals: { jest: true },
    parser: tsParser,
    // Preserve the `ts` override's JSX + type-aware parserOptions (overrides.js:20-29).
    // Flat config merges languageOptions per matching block in array order; this
    // block matches after `ts`, and without an explicit parserOptions here a naive
    // merge could drop JSX support for `.test.tsx`/`.spec.tsx` files. ESLint 10's
    // languageOptions merge actually preserves keys the later block omits, but this
    // is pinned explicitly so the behavior doesn't silently depend on merge internals.
    parserOptions: {
      ecmaFeatures: { jsx: true },
      extraFileExtensions: ['.vue', '.svelte'],
      project: true,
      tsconfigRootDir: process.cwd(),
    },
  },
  rules: {
    ...jest.configs['flat/all'].rules,
    ...jestDomRules,
    // The autofix always imports from '@jest/globals' regardless of globalPackage,
    // so only enable it when the project declares that package (else it injects
    // a broken or undeclared import into Vitest-globals / plain-jest repos).
    'jest/prefer-importing-jest-globals': declaresJestGlobals ? 'error' : 'off',
    'jest/prefer-spy-on': 'warn',
    'jest/require-top-level-describe': 'error',
    'jest/unbound-method': 'off',
    'jest/valid-expect': jestValidExpect,
    ...vitestRelaxedJestRules,
    ...testingLibraryRules,
    'unicorn/no-array-callback-reference': 'off',
    'unicorn/prevent-abbreviations': ['warn', { ignore: [/e2e/] }],
  },
  settings: {
    jest: {
      // Recognize `import { describe, it, expect } from '<pkg>'` as test globals.
      // Detected per consumer project ('@jest/globals' or 'vitest'); never hardcode.
      globalPackage: jestGlobalPackage,
    },
  },
};

// Cypress files
export const cypressConfig = {
  files: ['**/*.cy.*'],
  rules: {
    ...cypress.configs.recommended.rules,
  },
};

// Export all overrides
export const baseOverrides = [
  ts,
  css,
  scss,
  less,
  yaml,
  toml,
  md,
  packageJson,
  htmlConfig,
  jsonc,
  json5,
  jestJs,
  jestTs,
  cypressConfig,
];
