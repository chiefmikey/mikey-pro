// CloudFront Functions run on cloudfront-js-2.0: ES 5.1 plus a short list of
// later features, and no path convention tells them apart. `eslint --fix`
// rewrote `const request = event.request;` into destructuring there, which the
// runtime rejects. What the runtime has, and nothing else, is here:
// https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-javascript-runtime-20.html

/* eslint-disable security/detect-non-literal-fs-filename -- the path is that of the file being linted */
import { readFileSync, statSync } from 'node:fs';

import { parse } from '@typescript-eslint/parser';

// A deployed function is 10 KB at most; its source may carry more comments.
const LARGEST_SOURCE = 256 * 1024;
// Cheap test before parsing: hardly any file has this.
const HANDLER = /\bfunction\s+handler\s*\(\s*event\b/u;

const isHandler = (node) =>
  node.type === 'FunctionDeclaration' &&
  node.id?.name === 'handler' &&
  !node.generator &&
  node.params[0]?.type === 'Identifier' &&
  node.params[0].name === 'event';

const isNamed = (node, name) =>
  node?.type === 'Identifier' && node.name === name;

// `module.exports`, `exports.x = ...`, or an import of anything but the one
// module the runtime offers that way: each belongs to Node or a bundler.
const belongsElsewhere = (node) => {
  if (node.type === 'ImportDeclaration' || node.type === 'ImportExpression') {
    return node.source.value !== 'cloudfront';
  }
  if (node.type === 'MemberExpression') {
    return (
      isNamed(node.object, 'module') &&
      (node.property.name ?? node.property.value) === 'exports'
    );
  }
  return (
    node.type === 'AssignmentExpression' && isNamed(node.left.object, 'exports')
  );
};

const someNode = (value, matches) => {
  if (Array.isArray(value)) {
    return value.some((child) => someNode(child, matches));
  }
  if (typeof value?.type !== 'string') {
    return false;
  }
  return (
    matches(value) ||
    Object.values(value).some((child) => someNode(child, matches))
  );
};

const isFunctionSource = (source) => {
  const { body } = parse(source, { sourceType: 'module' });
  return (
    body.some((node) => isHandler(node)) &&
    !body.some((node) => node.type.startsWith('Export')) &&
    !someNode(body, belongsElsewhere)
  );
};

/**
 * Whether the file at `filePath` holds a CloudFront Function: a top-level,
 * non-exported `function handler(event)`, no `export`, `module.exports` or
 * `exports.x =`, and no import but 'cloudfront'. Never throws; a missing,
 * unreadable or unparsable file is not one.
 * @param {string} filePath Absolute path of the file being linted
 * @returns {boolean}
 */
export const isCloudfrontFunction = (filePath) => {
  try {
    const stats = statSync(filePath);
    if (!stats.isFile() || stats.size > LARGEST_SOURCE) {
      return false;
    }
    const source = readFileSync(filePath, 'utf8');
    return HANDLER.test(source) && isFunctionSource(source);
  } catch {
    return false;
  }
};

// Every rule here asks for, or writes, a form the runtime does not have. Off,
// not merely unfixed: a warning gets the unsupported code written by hand.
const UNSUPPORTED = [
  // Destructuring, spread, `Object.hasOwn`, `??=`, the `u` flag, error causes
  'logical-assignment-operators',
  'prefer-destructuring',
  'prefer-object-has-own',
  'prefer-object-spread',
  'prefer-spread',
  'preserve-caught-error',
  'require-unicode-regexp',
  'unicorn/consistent-destructuring',
  'unicorn/import-style',
  'unicorn/no-await-expression-member',
  'unicorn/no-immediate-mutation',
  'unicorn/prefer-spread',
  // Default parameters, optional catch binding, numeric separators, modules
  'unicorn/numeric-separators-style',
  'unicorn/prefer-default-parameters',
  'unicorn/prefer-export-from',
  'unicorn/prefer-module',
  'unicorn/prefer-node-protocol',
  'unicorn/prefer-optional-catch-binding',
  'unicorn/prefer-top-level-await',
  // `for-of`, which is what each of these leads to
  'unicorn/no-array-for-each',
  'unicorn/no-array-reduce',
  'unicorn/no-for-loop',
  // `??`/`||` rewrites
  'unicorn/prefer-logical-operator-over-ternary',
  // Async callbacks, which the runtime does not have
  'promise/prefer-await-to-callbacks',
  'promise/prefer-await-to-then',
  // Builtins the runtime does not list
  'unicorn/no-array-reverse',
  'unicorn/no-array-sort',
  'unicorn/prefer-add-event-listener',
  'unicorn/prefer-array-flat',
  'unicorn/prefer-array-flat-map',
  'unicorn/prefer-at',
  'unicorn/prefer-bigint-literals',
  'unicorn/prefer-blob-reading-methods',
  'unicorn/prefer-class-fields',
  'unicorn/prefer-classlist-toggle',
  'unicorn/prefer-dom-node-append',
  'unicorn/prefer-dom-node-dataset',
  'unicorn/prefer-dom-node-remove',
  'unicorn/prefer-dom-node-text-content',
  'unicorn/prefer-event-target',
  'unicorn/prefer-keyboard-event-key',
  'unicorn/prefer-modern-dom-apis',
  'unicorn/prefer-object-from-entries',
  'unicorn/prefer-reflect-apply',
  'unicorn/prefer-response-static-json',
  'unicorn/prefer-set-has',
  'unicorn/prefer-set-size',
  'unicorn/prefer-string-raw',
  'unicorn/prefer-string-replace-all',
  'unicorn/prefer-structured-clone',
  // No browser runs this
  'compat/compat',
];

export const cloudfrontFunctions = {
  files: [['**/*.js', isCloudfrontFunction]],
  rules: {
    ...Object.fromEntries(UNSUPPORTED.map((rule) => [rule, 'off'])),
    'import-x/no-unresolved': [
      'error',
      { commonjs: true, ignore: ['^node:', '^cloudfront$'] },
    ],
    // The runtime calls `handler`, and `catch (error)` must name its error.
    'no-unused-vars': [
      'error',
      { caughtErrors: 'none', varsIgnorePattern: '^handler$' },
    ],
    // Trailing commas in arguments and parameters are ES2017.
    'prettier/prettier': [
      'warn',
      {
        endOfLine: 'lf',
        parser: 'babel',
        singleQuote: true,
        trailingComma: 'es5',
      },
    ],
  },
};
