// Modern overrides for different file types and frameworks
import html from '@html-eslint/eslint-plugin';
import htmlParser from '@html-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import cypress from 'eslint-plugin-cypress';
import importX from 'eslint-plugin-import-x';
import jest from 'eslint-plugin-jest';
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

import { detectWorkspaceOverrides } from './jest-global-package.js';
import { stylesheetParser } from './stylesheetParser.js';
import {
  declaresJestGlobals,
  jestDomRules,
  jestFrameworkRules,
  jestGlobalPackage,
  testGlobals,
  testingLibraryRules,
  testingLibrarySettings,
} from './testRules.js';
import { typescriptParser } from './typescriptParser.js';
import { typescriptProject } from './typescriptProject.js';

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

// TypeScript configuration
export const ts = {
  files: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
  languageOptions: {
    ecmaVersion: 'latest',
    parser: typescriptParser,
    parserOptions: {
      ecmaFeatures: { jsx: true },
      extraFileExtensions: ['.vue', '.svelte'],
      project: typescriptProject,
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
    // Demands `value!` where the code says `value as T`, and `!` is what
    // no-non-null-assertion forbids: with both on, neither form passes.
    '@typescript-eslint/non-nullable-type-assertion-style': 'off',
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
    // Off, like `checksVoidReturn` above: flags idiomatic callback-returning-
    // value patterns such as `http.createServer(app.callback())` (Koa) that are
    // not bugs. Added to `configs.all` in typescript-eslint 8.56.
    '@typescript-eslint/strict-void-return': 'off',
    '@typescript-eslint/switch-exhaustiveness-check': 'error',
    '@typescript-eslint/unbound-method': 'off',
    '@typescript-eslint/use-unknown-in-catch-callback-variable': 'off',
    // TypeScript reports undefined names itself, and core `no-undef` does not
    // see type namespaces (`NodeJS.Timeout`); typescript-eslint says to turn it
    // off for TypeScript files. JavaScript files keep it.
    'no-undef': 'off',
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

// Test-file globs shared by the root Jest overrides and the per-workspace ones.
const JEST_JS_GLOBS = [
  '**/*.{test,spec}.{js,jsx,mjs,cjs}',
  '**/__tests__/**/*.{js,jsx,mjs,cjs}',
  '**/__mocks__/**/*.{js,jsx,mjs,cjs}',
];
const JEST_TS_GLOBS = [
  '**/*.{test,spec}.{ts,tsx,mts,cts}',
  '**/__tests__/**/*.{ts,tsx,mts,cts}',
  '**/__mocks__/**/*.{ts,tsx,mts,cts}',
];

// Build a Jest JavaScript override. `scope` is a workspace member directory
// relative to the project root ('' for the root block).
const makeJestJs = (settings, scope = '') => {
  const framework = jestFrameworkRules(settings);
  return {
    files: JEST_JS_GLOBS.map((glob) => (scope ? `${scope}/${glob}` : glob)),
    languageOptions: {
      globals: testGlobals,
    },
    rules: {
      ...jest.configs['flat/all'].rules,
      ...jestDomRules,
      // Disable rules requiring TypeScript type checking (not available in JS files)
      'jest/no-error-equal': 'off',
      'jest/no-unnecessary-assertion': 'off',
      'jest/prefer-importing-jest-globals': framework.preferImporting,
      'jest/prefer-spy-on': 'warn',
      'jest/require-top-level-describe': 'error',
      'jest/unbound-method': 'off',
      'jest/valid-expect': framework.validExpect,
      ...framework.relaxed,
      'jest/valid-expect-with-promise': 'off',
      ...testingLibraryRules,
      'unicorn/no-array-callback-reference': 'off',
      'unicorn/prevent-abbreviations': ['warn', { ignore: [/e2e/u] }],
    },
    settings: {
      jest: {
        // Recognize `import { describe, it, expect } from '<pkg>'` as test globals.
        // Detected per project ('@jest/globals' or 'vitest'); never hardcode.
        globalPackage: settings.globalPackage,
      },
      ...testingLibrarySettings,
    },
  };
};

// Build a Jest TypeScript override (see makeJestJs for `scope`).
const makeJestTs = (settings, scope = '') => {
  const framework = jestFrameworkRules(settings);
  return {
    files: JEST_TS_GLOBS.map((glob) => (scope ? `${scope}/${glob}` : glob)),
    languageOptions: {
      globals: testGlobals,
      parser: typescriptParser,
      // Preserve the `ts` override's JSX + type-aware parserOptions (overrides.js:20-29).
      // Flat config merges languageOptions per matching block in array order; this
      // block matches after `ts`, and without an explicit parserOptions here a naive
      // merge could drop JSX support for `.test.tsx`/`.spec.tsx` files. ESLint 10's
      // languageOptions merge actually preserves keys the later block omits, but this
      // is pinned explicitly so the behavior doesn't silently depend on merge internals.
      parserOptions: {
        ecmaFeatures: { jsx: true },
        extraFileExtensions: ['.vue', '.svelte'],
        project: typescriptProject,
        tsconfigRootDir: process.cwd(),
      },
    },
    rules: {
      ...jest.configs['flat/all'].rules,
      ...jestDomRules,
      'jest/prefer-importing-jest-globals': framework.preferImporting,
      'jest/prefer-spy-on': 'warn',
      'jest/require-top-level-describe': 'error',
      'jest/unbound-method': 'off',
      'jest/valid-expect': framework.validExpect,
      ...framework.relaxed,
      ...testingLibraryRules,
      'unicorn/no-array-callback-reference': 'off',
      'unicorn/prevent-abbreviations': ['warn', { ignore: [/e2e/u] }],
    },
    settings: {
      jest: {
        globalPackage: settings.globalPackage,
      },
      ...testingLibrarySettings,
    },
  };
};

// Jest JavaScript files
export const jestJs = makeJestJs({
  declaresJestGlobals,
  globalPackage: jestGlobalPackage,
});

// Jest TypeScript files
export const jestTs = makeJestTs({
  declaresJestGlobals,
  globalPackage: jestGlobalPackage,
});

// Monorepo: workspace members whose test framework differs from the root's get
// their own scoped blocks (after the root ones, so they win). Empty for a
// single-package project.
export const workspaceJestOverrides = detectWorkspaceOverrides().flatMap(
  ({ relative, settings }) => [
    makeJestJs(settings, relative),
    makeJestTs(settings, relative),
  ],
);

// Cypress files
export const cypressConfig = {
  files: ['**/*.cy.*'],
  rules: {
    ...cypress.configs.recommended.rules,
  },
};

// `compat/compat` checks code against the browsers it ships to, so it says
// nothing useful about code only Node runs (`new URL()` "not supported in
// op_mini all"). Keep these to paths that cannot be browser bundles.
const CODE_EXTENSIONS = '{js,jsx,mjs,cjs,ts,tsx,mts,cts}';
export const compatNodeCode = {
  files: [
    `**/server/**/*.${CODE_EXTENSIONS}`,
    `**/apps/api/**/*.${CODE_EXTENSIONS}`,
    `**/*.{test,spec,config}.${CODE_EXTENSIONS}`,
    `**/{test,tests,__tests__,__mocks__,e2e}/**/*.${CODE_EXTENSIONS}`,
  ],
  rules: {
    'compat/compat': 'off',
  },
};
// `scripts/` holds Node tooling, except under a web root, where it is the
// page's own JavaScript.
export const compatNodeScripts = {
  files: [`**/scripts/**/*.${CODE_EXTENSIONS}`],
  ignores: ['**/{src,public,static,assets}/**'],
  rules: {
    'compat/compat': 'off',
  },
};

// Vite bundles its own config files and replaces `__dirname` in them, so it
// works there even in an ES module.
export const viteConfigs = {
  files: ['**/{vite,vitest,electron.vite}.config.{js,mjs,cjs,ts,mts,cts}'],
  rules: {
    'unicorn/prefer-module': 'off',
  },
};

// A typed fixture has to carry every property of its type, read or not.
export const testFixtures = {
  files: [
    `**/*.{test,spec}.${CODE_EXTENSIONS}`,
    `**/{test,tests,__tests__,__mocks__,e2e}/**/*.${CODE_EXTENSIONS}`,
  ],
  rules: {
    'unicorn/no-unused-properties': 'off',
  },
};

// Export all overrides
export const baseOverrides = [
  ts,
  css,
  scss,
  less,
  yaml,
  yamlWorkflows,
  toml,
  md,
  packageJson,
  htmlConfig,
  jsonc,
  json5,
  jestJs,
  jestTs,
  ...workspaceJestOverrides,
  cypressConfig,
  compatNodeCode,
  compatNodeScripts,
  viteConfigs,
  testFixtures,
];
