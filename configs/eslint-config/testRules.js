// Rule sets shared by the Jest JavaScript and TypeScript overrides: the jest
// plugin's Vitest relaxation, jest/valid-expect options, the Testing Library
// and jest-dom correctness-only sets, and the files other runners own.
import jest from 'eslint-plugin-jest';
import globals from 'globals';

import {
  declaresTestingLibrary,
  detectJestGlobals,
} from './jest-global-package.js';

// Computed once at module load from the consumer's nearest package.json
const { declaresJestGlobals, globalPackage: jestGlobalPackage } =
  detectJestGlobals();
export { declaresJestGlobals, jestGlobalPackage };

// describe, it, expect and friends, for projects that use them unimported
// (Jest's default, Vitest's `globals: true`); without them no-undef flags every
// call. Both sets everywhere: a project can be midway between frameworks, and a
// name from the wrong one throws as soon as the test runs.
export const testGlobals = { ...globals.jest, ...globals.vitest };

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
// Rule fragments that depend on which test framework a package uses. Called
// for the start directory's project and for each framework a file can have.
export const jestFrameworkRules = ({
  declaresJestGlobals: declares,
  globalPackage,
}) => ({
  // The autofix always imports from '@jest/globals' regardless of globalPackage,
  // so only enable it when the package declares that dependency (else it injects
  // a broken or undeclared import into Vitest-globals / plain-jest repos).
  preferImporting: declares ? 'error' : 'off',
  relaxed:
    globalPackage === 'vitest'
      ? Object.fromEntries(
          Object.keys(jest.configs['flat/all'].rules)
            .filter((name) => !VITEST_KEPT_JEST_RULES.has(name))
            .map((name) => [name, 'off']),
        )
      : {},
  // Vitest's expect(value, message) takes a second argument (the failure
  // message); Jest's does not. jest/valid-expect defaults to maxArgs 1.
  validExpect: ['error', { maxArgs: globalPackage === 'vitest' ? 2 : 1 }],
});

const rootFrameworkRules = jestFrameworkRules({
  declaresJestGlobals,
  globalPackage: jestGlobalPackage,
});
export const vitestRelaxedJestRules = rootFrameworkRules.relaxed;
export const jestValidExpect = rootFrameworkRules.validExpect;

// Testing Library and jest-dom rules for test files: correctness rules only.
// Test files include .tsx since 10.3.6, so React component tests got both
// plugins' full opinionated sets: 548 errors on one real repo that had 36 on
// 10.3.4, 54 on another that had 0, nearly all style. Rules not listed here are
// not enabled. Applies to Jest and Vitest alike (neither plugin cares which).
export const testingLibraryRules = {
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

// The plugin's default ("aggressive reporting") treats any `render`, `screen`
// or `findBy*` call as Testing Library's, so wrappers like './test-utils' are
// covered. In a project that does not use Testing Library that flags correct
// code: react-dom's `root.render()` inside act(), which React requires. There,
// 'off' limits the rules to files importing '@testing-library/*' directly.
// `null` is that default, and unlike `{}` it replaces an earlier 'off'.
export const testingLibrarySettingsFor = (declared) => ({
  'testing-library/utils-module': declared ? null : 'off',
});
export const testingLibrarySettings = testingLibrarySettingsFor(
  declaresTestingLibrary(),
);

// jest-dom: every rule here is a "use the nicer matcher" preference, and their
// autofixes rewrite assertions (e.g. getAttribute() -> toHaveAttribute()), none
// can hide a failing test. All off.
export const jestDomRules = {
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

// `*.spec.ts` is Playwright's naming too, and `*.test.js` that of Node's own
// runner. A jest rule has nothing true to say about their `test` and `expect`
// (the padding rules do not even look at where they come from), so each skips a
// file that loads one. Wrapped in place, so `jest` stays the object a consumer's
// own config registers.
const OTHER_RUNNERS = new Set([
  '@playwright/test',
  'bun:test',
  'node:test',
  'playwright/test',
]);

// The module behind `require('x')` and what is read or called off it, as in
// `require('x').test`
const requiredBy = (node) => {
  if (node?.type === 'CallExpression') {
    return node.callee.name === 'require'
      ? node.arguments[0]?.value
      : requiredBy(node.callee);
  }
  return node?.type === 'MemberExpression'
    ? requiredBy(node.object)
    : undefined;
};

// The modules a top-level statement loads when the file runs
const loadedBy = (node) => {
  switch (node.type) {
    case 'ExpressionStatement': {
      return [requiredBy(node.expression)];
    }
    case 'ImportDeclaration': {
      return node.importKind === 'type' ? [] : [node.source.value];
    }
    case 'TSImportEqualsDeclaration': {
      return [node.moduleReference.expression?.value];
    }
    case 'VariableDeclaration': {
      return node.declarations.map(({ init }) => requiredBy(init));
    }
    default: {
      return [];
    }
  }
};

const runsOnOtherRunner = ({ sourceCode }) =>
  sourceCode.ast.body.some((node) =>
    loadedBy(node).some((name) => OTHER_RUNNERS.has(name)),
  );
/**
 * Silence every rule of eslint-plugin-jest in a file that another test runner
 * runs.
 * @param {Record<string, import('eslint').Rule.RuleModule>} rules The plugin's
 * rule map, changed in place
 */
export const skipOtherRunners = (rules) => {
  Object.assign(
    rules,
    Object.fromEntries(
      Object.entries(rules).map(([name, rule]) => [
        name,
        {
          ...rule,
          create: (context) =>
            runsOnOtherRunner(context) ? {} : rule.create(context),
        },
      ]),
    ),
  );
};
