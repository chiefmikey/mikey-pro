// `eslint --fix` runs unattended (commit hooks, agents), and a rule's fixer does
// not see types. These rules stay on, but in a file a type checker reads they
// only report: applying their rewrite can turn a passing typecheck red.
// `tests/autofix.test.js` fails if one has no sample that reports it.
export const REPORT_ONLY_WHEN_TYPED = {
  '@typescript-eslint': ['consistent-type-definitions'],
  unicorn: [
    'no-for-loop',
    'no-new-array',
    'no-static-only-class',
    'no-useless-undefined',
    'prefer-add-event-listener',
    'prefer-classlist-toggle',
    'prefer-dom-node-append',
    'prefer-dom-node-dataset',
    'prefer-global-this',
    'prefer-includes',
    'prefer-modern-dom-apis',
    'prefer-native-coercion-functions',
    'prefer-object-from-entries',
    'prefer-regexp-test',
    'prefer-single-call',
    'prefer-string-raw',
    'prefer-string-replace-all',
  ],
};

// Vue and Svelte files may hold TypeScript; a JavaScript file may opt in to
// checking with `// @ts-check`.
const TYPED_FILE = /\.(?:[cm]?ts|tsx|vue|svelte)$/u;
const isTypeChecked = ({ filename, sourceCode }) =>
  TYPED_FILE.test(filename) || sourceCode.text.includes('@ts-check');

const withoutFix = (context) =>
  Object.create(context, {
    report: {
      value: (descriptor) => context.report({ ...descriptor, fix: undefined }),
    },
  });

const reportOnlyWhenTyped = (rule) => ({
  ...rule,
  create: (context) =>
    rule.create(isTypeChecked(context) ? withoutFix(context) : context),
});

// Wrapped in place, so each plugin stays the object a consumer's own config
// registers (a second object under the same name is a config error).
export const guardTypedFixes = (plugins) => {
  for (const [name, ruleNames] of Object.entries(REPORT_ONLY_WHEN_TYPED)) {
    // eslint-disable-next-line security/detect-object-injection -- a key of the constant above
    const plugin = plugins[name];
    // A new object: typescript-eslint's rule map cannot be written to.
    plugin.rules = {
      ...plugin.rules,
      ...Object.fromEntries(
        ruleNames.map((rule) => [
          rule,
          // eslint-disable-next-line security/detect-object-injection -- a name from the constant above
          reportOnlyWhenTyped(plugin.rules[rule]),
        ]),
      ),
    };
  }
};
