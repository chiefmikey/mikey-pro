import path from 'node:path';

import recommended from 'stylelint-config-recommended';
import standard from 'stylelint-config-standard';
import standardScss from 'stylelint-config-standard-scss';

import htmlSyntax from './htmlSyntax.js';

// Web pages get the correctness and hard-coded value rules, not the house style
// for stylesheets: on real pages those conventions are thousands of findings,
// mostly inside style="" attributes.
const pageConventions = [
  ...Object.keys({ ...standard.rules, ...standardScss.rules }).filter(
    (rule) => !(rule in recommended.rules),
  ),
  'declaration-no-important',
  // style="" left empty by a template is not a broken stylesheet
  'no-empty-source',
  'order/properties-alphabetical-order',
  'unit-disallowed-list',
];

// Rooted for the same reason as ignoreFiles
const pageFiles = ['/**/*.htm', '/**/*.html'];

const durationValues = [
  String.raw`/\d*\.?\d+m?s\b/`,
  '/^(none|inherit|initial|unset|revert)$/i',
  String.raw`/var\(/`,
];

const config = {
  extends: [
    'stylelint-config-standard',
    'stylelint-config-standard-scss',
    path.join(import.meta.dirname, 'vue.js'),
  ],
  ignoreFiles: [
    '**/*.js',
    '**/*.cjs',
    '**/*.mjs',
    '**/*.ts',
    '**/*.json',
    '**/*.pi',
    // Folders that tools fill on their own. Stylelint resolves a relative glob
    // from this file's own folder, which in a consumer is under node_modules, so
    // these start at the filesystem root to reach the project.
    '/**/.angular/**',
    '/**/.cache/**',
    '/**/.netlify/**',
    '/**/.parcel-cache/**',
    '/**/.playwright-mcp/**',
    '/**/.svelte-kit/**',
    '/**/.tox/**',
    '/**/.turbo/**',
    '/**/.venv*/**',
    '/**/.vercel/**',
    '/**/.wrangler/**',
    '/**/blob-report/**',
    '/**/playwright-report/**',
    '/**/site-packages/**',
    '/**/storybook-static/**',
    '/**/test-results/**',
    '/**/venv/**',
  ],
  overrides: [
    {
      // Without a syntax of its own a whole page is parsed as a stylesheet, and
      // ordinary text fails with CssSyntaxError.
      customSyntax: htmlSyntax,
      files: [...pageFiles, '/**/*.svelte'],
    },
    {
      files: pageFiles,
      rules: Object.fromEntries(pageConventions.map((rule) => [rule, null])),
    },
  ],
  plugins: [
    'stylelint-scss',
    'stylelint-order',
    'stylelint-declaration-strict-value',
  ],
  rules: {
    'color-function-notation': 'modern',
    'color-named': 'never',
    // Stylelint matches the name WITHOUT the leading `--`.
    'custom-property-pattern': '^[a-z0-9-]+$',
    'declaration-no-important': true,
    // Require an explicit time unit anywhere in the value (decimals and any
    // component order are fine); keywords and var() pass through.
    'declaration-property-value-allowed-list': {
      animation: durationValues,
      transition: durationValues,
    },
    'declaration-property-value-disallowed-list': {
      '/^grid/': ['auto'],
    },
    'function-calc-no-unspaced-operator': true,
    'max-nesting-depth': 3,
    'media-feature-name-no-vendor-prefix': true,
    'number-max-precision': 4,
    'order/properties-alphabetical-order': true,
    'property-no-vendor-prefix': true,
    // Plugin rules are namespaced; the bare name is an "Unknown rule".
    'scale-unlimited/declaration-strict-value': [
      // color-scheme, *-color-adjust, color-interpolation and color-rendering
      // take keywords only, so no variable can stand in for them.
      ['/color(?!-(?:scheme|adjust|interpolation|rendering))/', 'z-index'],
      {
        ignoreKeywords: [
          'auto',
          'currentColor',
          // value-keyword-case wants the lowercase spelling
          'currentcolor',
          'inherit',
          'initial',
          'revert',
          'revert-layer',
          'transparent',
          'unset',
        ],
      },
    ],
    'scss/at-extend-no-missing-placeholder': true,
    'scss/no-duplicate-mixins': true,
    // Prettier wraps a long calc() right after the operator
    'scss/operator-no-newline-after': null,
    'scss/selector-no-redundant-nesting-selector': true,
    'selector-class-pattern': '^[a-z][a-zA-Z0-9-]*$',
    'selector-max-compound-selectors': 4,
    'selector-max-specificity': '0,4,2',
    'shorthand-property-no-redundant-values': true,
    'time-min-milliseconds': 100,
    'unit-disallowed-list': ['pt'],
    'value-no-vendor-prefix': true,
  },
};

export default config;
