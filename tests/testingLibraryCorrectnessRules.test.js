/**
 * Testing Library / jest-dom correctness-only regression guard (after 10.3.18)
 *
 * Since 10.3.6 test-file globs cover `.tsx`, so React component tests got the
 * full eslint-plugin-testing-library and eslint-plugin-jest-dom sets. On real
 * repos that was noise, not defects (548 errors on a repo that had 36 on
 * 10.3.4; 54 on one that had 0): prefer-in-document, render-result-naming-
 * convention, prefer-screen-queries, prefer-focus, no-manual-cleanup...
 *
 * Consumers now get only the rules that catch a test passing or hanging for
 * the wrong reason. For Vitest projects, two jest rules that misfire on
 * Vitest idioms are off as well (no-standalone-expect, valid-describe-callback).
 *
 * Each case lints a React `.test.tsx` through the shipped flat config, with
 * cwd pointed at a fixture project (the config detects Jest vs Vitest from the
 * nearest package.json at module load; same technique as
 * jest-global-package.test.js).
 */

/* eslint-disable security/detect-non-literal-fs-filename -- fixture projects are written under a per-run temporary directory, by design */
import { randomBytes } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ESLint } from 'eslint';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const repositoryRoot = path.join(import.meta.dirname, '..');
const configPath = path.join(
  repositoryRoot,
  'configs',
  'eslint-config',
  'index.js',
);

// Correct, idiomatic tests that the plugins' style rules used to flag.
const noisyButCorrect = [
  "import { act, cleanup, render, screen, waitFor } from '@testing-library/react';",
  "import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';",
  '',
  'const fetchSpy = vi.fn();',
  '',
  'beforeEach(() => {',
  "  vi.stubGlobal('fetch', fetchSpy);",
  '});',
  '',
  'afterEach(() => {',
  '  cleanup();',
  // An intentional guard in a hook, not a stray assertion.
  '  expect(fetchSpy).not.toHaveBeenCalled();',
  '  vi.unstubAllGlobals();',
  '});',
  '',
  // Vitest's options-object describe signature.
  "describe('Button', { timeout: 0 }, () => {",
  '  beforeEach(() => {',
  '    render(<button disabled>Save</button>);',
  '  });',
  '',
  // Vitest-only conditional modifier.
  "  it.skipIf(false)('is guarded', () => {",
  '    expect(1).toBe(1);',
  '  });',
  '',
  "  it('is disabled', async () => {",
  '    const wrapper = render(<button disabled>Save</button>);',
  '    const { getByText } = wrapper;',
  "    const button = getByText('Save');",
  '    expect(button.disabled).toBe(true);',
  "    expect(button.getAttribute('type')).toBe('submit');",
  "    expect(button.textContent).toBe('Save');",
  '    expect(document.activeElement).toBe(button);',
  "    expect(screen.queryByText('Save')).not.toBeNull();",
  "    expect(screen.getByText('Gone')).not.toBeInTheDocument();",
  "    await waitFor(() => screen.getByText('Save'));",
  '    screen.debug();',
  '  });',
  '});',
  '',
].join('\n');

// Real bugs: each one makes a test pass, hang or mislead for the wrong reason.
const realBugs = [
  "import { act, render, screen, waitFor } from '@testing-library/react';",
  "import { expect, it } from 'vitest';",
  '',
  "it('has real bugs', async () => {",
  '  render(<button>Save</button>);',
  // Un-awaited async query: asserts on a Promise, not the DOM.
  "  screen.findByText('Save');",
  // Un-awaited async util.
  '  waitFor(() => expect(1).toBe(1));',
  // Awaiting a synchronous query.
  "  await screen.getByText('Save');",
  // act() around a Testing Library utility.
  '  act(() => {',
  '    render(<div />);',
  '  });',
  // Several assertions on the same value in one waitFor.
  '  await waitFor(() => {',
  "    expect(screen.getByText('Save')).toBeTruthy();",
  "    expect(screen.getByText('Save')).toBeDefined();",
  '  });',
  '});',
  '',
].join('\n');

const realBugRules = {
  'testing-library/await-async-queries': 1,
  'testing-library/await-async-utils': 1,
  'testing-library/no-await-sync-queries': 1,
  'testing-library/no-unnecessary-act': 1,
  'testing-library/no-wait-for-multiple-assertions': 1,
};

const domImport = [
  "import { screen } from '@testing-library/dom';",
  "import { expect, it } from 'vitest';",
  '',
  "it('uses the DOM package directly', () => {",
  "  expect(screen.queryByText('x')).toBeNull();",
  '});',
  '',
].join('\n');

// A React component test with no Testing Library anywhere: `root.render` is
// react-dom's, and React requires act() around it.
const reactDomOnly = [
  "import { act } from 'react';",
  "import { createRoot } from 'react-dom/client';",
  "import { expect, it } from 'vitest';",
  '',
  "it('renders', async () => {",
  "  const container = document.createElement('div');",
  '  const root = createRoot(container);',
  '  await act(async () => {',
  '    root.render(<button>Save</button>);',
  '  });',
  "  expect(container.textContent).toBe('Save');",
  '});',
  '',
].join('\n');

// Testing Library reached through a project's own wrapper module.
const wrappedUtilities = [
  "import { expect, it } from 'vitest';",
  '',
  "import { render, screen } from './test-utils';",
  '',
  "it('forgets to await', () => {",
  '  render(<button>Save</button>);',
  "  screen.findByText('Save');",
  '  expect(1).toBe(1);',
  '});',
  '',
].join('\n');

const testingLibraryMessages = (messages) =>
  messages
    .filter((message) => message.ruleId?.startsWith('testing-library/'))
    .map((message) => message.ruleId);

// Rules turned off for every project (Jest and Vitest alike).
const STYLE_RULES = [
  'jest-dom/prefer-checked',
  'jest-dom/prefer-enabled-disabled',
  'jest-dom/prefer-focus',
  'jest-dom/prefer-in-document',
  'jest-dom/prefer-required',
  'jest-dom/prefer-to-have-attribute',
  'jest-dom/prefer-to-have-class',
  'jest-dom/prefer-to-have-style',
  'jest-dom/prefer-to-have-text-content',
  'jest-dom/prefer-to-have-value',
  'testing-library/no-debugging-utils',
  'testing-library/no-manual-cleanup',
  'testing-library/no-render-in-lifecycle',
  'testing-library/prefer-explicit-assert',
  'testing-library/prefer-find-by',
  'testing-library/prefer-presence-queries',
  'testing-library/prefer-query-by-disappearance',
  'testing-library/prefer-screen-queries',
  'testing-library/render-result-naming-convention',
];

// Off only for Vitest projects: they misfire on Vitest idioms.
const VITEST_ONLY_OFF_RULES = [
  'jest/no-standalone-expect',
  'jest/valid-describe-callback',
];

// Rules proven to be exercised by the fixture (see the control test below).
const NOISE_PRODUCING_RULES = [
  'jest-dom/prefer-enabled-disabled',
  'jest-dom/prefer-focus',
  'jest-dom/prefer-in-document',
  'jest-dom/prefer-to-have-attribute',
  'jest-dom/prefer-to-have-text-content',
  'testing-library/no-debugging-utils',
  'testing-library/no-manual-cleanup',
  'testing-library/no-render-in-lifecycle',
  'testing-library/prefer-find-by',
  'testing-library/prefer-presence-queries',
  'testing-library/prefer-screen-queries',
  'testing-library/render-result-naming-convention',
];

const countsByRule = (messages, rules) =>
  Object.fromEntries(
    rules.map((rule) => [
      rule,
      messages.filter((message) => message.ruleId === rule).length,
    ]),
  );
const zeros = (rules) => Object.fromEntries(rules.map((rule) => [rule, 0]));

// Writes a fixture project and returns a function that lints a file in it.
const createProject = async ({
  devDependencies,
  extraRules = {},
  name,
  temporaryDirectory,
}) => {
  const directory = path.join(temporaryDirectory, name);
  mkdirSync(directory, { recursive: true });
  writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({ devDependencies, name }),
    'utf8',
  );
  writeFileSync(
    path.join(directory, 'tsconfig.json'),
    JSON.stringify({ extends: '../../tsconfig.json', include: ['**/*'] }),
    'utf8',
  );

  // The config reads process.cwd() when overrides.js is first evaluated.
  vi.resetModules();
  const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(directory);
  let config;
  try {
    ({ default: config } = await import(`${configPath}?project=${name}`));
  } finally {
    cwdSpy.mockRestore();
  }

  const eslint = new ESLint({
    cwd: directory,
    overrideConfig: [
      ...config,
      ...(Object.keys(extraRules).length > 0
        ? [{ files: ['**/*.tsx'], rules: extraRules }]
        : []),
    ],
    overrideConfigFile: true,
  });
  return async (relativePath, content) => {
    // typescript-eslint's `project` lookup needs the file on disk.
    const filePath = path.join(directory, relativePath);
    writeFileSync(filePath, content, 'utf8');
    const [result] = await eslint.lintText(content, { filePath });
    return result.messages;
  };
};

// One Jest project, one Vitest project, and the same Vitest project with every
// turned-off rule forced back on, to prove the fixture really triggers them (a
// zero result is not vacuous).
const createProjects = async (temporaryDirectory) => {
  const projects = new Map([
    [
      'vitest',
      await createProject({
        devDependencies: { vitest: '^5.1.2' },
        name: 'vitest-project',
        temporaryDirectory,
      }),
    ],
    [
      'jest',
      await createProject({
        devDependencies: { '@jest/globals': '^30.0.0', jest: '^30.0.0' },
        name: 'jest-project',
        temporaryDirectory,
      }),
    ],
    [
      'vitestAllOn',
      await createProject({
        devDependencies: { vitest: '^5.1.2' },
        extraRules: Object.fromEntries(
          [...STYLE_RULES, ...VITEST_ONLY_OFF_RULES].map((rule) => [
            rule,
            'error',
          ]),
        ),
        name: 'vitest-all-on-project',
        temporaryDirectory,
      }),
    ],
    [
      'withTestingLibrary',
      await createProject({
        devDependencies: { '@testing-library/react': '^16', vitest: '^5.1.2' },
        name: 'with-testing-library-project',
        temporaryDirectory,
      }),
    ],
  ]);

  // Pay the one-time plugin / TypeScript program cost under hookTimeout.
  await Promise.all(
    [...projects.values()].map((project) =>
      project('warmup.test.tsx', 'export const warmup = 1;\n'),
    ),
  );
  return projects;
};

describe('testing-library and jest-dom rules with the shipped flat config', () => {
  let temporaryDirectory;
  let projects;

  beforeAll(async () => {
    temporaryDirectory = path.join(
      repositoryRoot,
      `testing-library-rules-tmp-${randomBytes(6).toString('hex')}`,
    );
    mkdirSync(temporaryDirectory, { recursive: true });
    projects = await createProjects(temporaryDirectory);
  }, 240_000);

  afterAll(() => {
    rmSync(temporaryDirectory, { force: true, recursive: true });
  });

  it('the fixture triggers every noisy rule once those rules are forced on', async () => {
    const messages = await projects.get('vitestAllOn')(
      'noisy.test.tsx',
      noisyButCorrect,
    );
    const counts = countsByRule(messages, [
      ...NOISE_PRODUCING_RULES,
      ...VITEST_ONLY_OFF_RULES,
    ]);

    for (const [rule, count] of Object.entries(counts)) {
      expect(count, rule).toBeGreaterThan(0);
    }
  });

  it.each(['vitest', 'jest'])(
    'reports none of the testing-library / jest-dom style rules in a %s project',
    async (name) => {
      const messages = await projects.get(name)(
        'noisy.test.tsx',
        noisyButCorrect,
      );

      expect(countsByRule(messages, STYLE_RULES)).toStrictEqual(
        zeros(STYLE_RULES),
      );
    },
  );

  it('turns off no-standalone-expect and valid-describe-callback in a Vitest project', async () => {
    const messages = await projects.get('vitest')(
      'noisy.test.tsx',
      noisyButCorrect,
    );

    expect(countsByRule(messages, VITEST_ONLY_OFF_RULES)).toStrictEqual(
      zeros(VITEST_ONLY_OFF_RULES),
    );
  });

  it('still reports a genuinely standalone expect in a Jest project', async () => {
    const messages = await projects.get('jest')(
      'standalone.test.tsx',
      [
        "import { describe, expect } from '@jest/globals';",
        '',
        "describe('x', () => {",
        '  expect(1).toBe(1);',
        '});',
        '',
      ].join('\n'),
    );

    expect(
      messages.filter(
        (message) => message.ruleId === 'jest/no-standalone-expect',
      ),
    ).toHaveLength(1);
  });

  it.each(['vitest', 'jest'])(
    'still reports every real Testing Library bug in a %s project',
    async (name) => {
      const messages = await projects.get(name)('bugs.test.tsx', realBugs);

      expect(countsByRule(messages, Object.keys(realBugRules))).toStrictEqual(
        realBugRules,
      );
    },
  );

  it.each(['vitest', 'jest'])(
    'still reports a @testing-library/dom import in a %s project',
    async (name) => {
      const messages = await projects.get(name)(
        'dom-import.test.tsx',
        domImport,
      );

      expect(
        messages.filter(
          (message) => message.ruleId === 'testing-library/no-dom-import',
        ),
      ).toHaveLength(1);
    },
  );

  it('stays silent on react-dom tests in a project without Testing Library', async () => {
    const messages = await projects.get('vitest')(
      'react-dom.test.tsx',
      reactDomOnly,
    );

    expect(testingLibraryMessages(messages)).toStrictEqual([]);
  });

  it('still checks wrapper modules in a project that declares Testing Library', async () => {
    const messages = await projects.get('withTestingLibrary')(
      'wrapped.test.tsx',
      wrappedUtilities,
    );

    expect(testingLibraryMessages(messages)).toStrictEqual([
      'testing-library/await-async-queries',
    ]);
  });
});
