// Other test runners share Jest's file names (`*.test.ts`, `*.spec.ts`) and its
// words (`test`, `it`, `describe`), and a jest rule has nothing true to say about
// theirs: `require-hook` calls every `test()` setup code, and the padding rules
// do not even look at where a name comes from. Decided per file from its imports,
// so it holds whatever package.json declares and in repos that mix runners.
const PLAYWRIGHT_MODULES = new Set(['@playwright/test', 'playwright/test']);
// These two also export helpers a Jest file may borrow (`mock` from node:test),
// so only importing a function that declares tests makes the file theirs.
const RUNNER_MODULES = new Set(['bun:test', 'node:test']);
const RUNNER_NAMES = new Set(['default', 'describe', 'it', 'suite', 'test']);
// 'default' stands for the whole module
const WHOLE_MODULE = ['default'];

const fromImport = ({ importKind, source, specifiers }) => ({
  module: source.value,
  names:
    importKind === 'type'
      ? []
      : specifiers
          .filter((specifier) => specifier.importKind !== 'type')
          .map((specifier) => specifier.imported?.name ?? 'default'),
});

const fromRequire = ({ declarations: [{ id, init }] }) =>
  init?.callee?.name === 'require'
    ? {
        module: init.arguments[0]?.value,
        names: id.properties?.map(({ key }) => key?.name) ?? WHOLE_MODULE,
      }
    : undefined;

const READERS = {
  ImportDeclaration: fromImport,
  // TypeScript's `import test = require('node:test')`
  TSImportEqualsDeclaration: ({ moduleReference }) => ({
    module: moduleReference.expression?.value,
    names: WHOLE_MODULE,
  }),
  VariableDeclaration: fromRequire,
};

const belongsToOtherRunner = ({ module, names }) =>
  (PLAYWRIGHT_MODULES.has(module) && names.length > 0) ||
  (RUNNER_MODULES.has(module) && names.some((name) => RUNNER_NAMES.has(name)));

const usesOtherRunner = ({ sourceCode }) =>
  sourceCode.ast.body.some((node) => {
    const imported = READERS[node.type]?.(node);
    return imported !== undefined && belongsToOtherRunner(imported);
  });

/**
 * Make every rule of a jest plugin skip files written for another test runner.
 * Wrapped in place, so the plugin stays the object a consumer's config registers.
 * @param {{ rules: Record<string, object> }} plugin eslint-plugin-jest
 */
export const skipOtherRunners = (plugin) => {
  Object.assign(
    plugin.rules,
    Object.fromEntries(
      Object.entries(plugin.rules).map(([name, rule]) => [
        name,
        {
          ...rule,
          create: (context) =>
            usesOtherRunner(context) ? {} : rule.create(context),
        },
      ]),
    ),
  );
};
