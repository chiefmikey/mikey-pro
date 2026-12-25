import path from 'node:path';

import { ESLint } from 'eslint';

import config from '../configs/eslint-config/index.js';

// What consumers reported on code with nothing wrong in it.
describe('ordinary code the shared config accepts', () => {
  let eslint;

  const rules = async (text, filePath) => {
    const [result] = await eslint.lintText(text, {
      filePath: path.join(import.meta.dirname, '..', filePath),
    });
    return result.messages.map((message) => message.ruleId);
  };

  beforeAll(async () => {
    eslint = new ESLint({
      overrideConfig: config,
      overrideConfigFile: true,
    });
    await rules('export const a = 1;\n', 'src/warm-up.js');
  }, 240_000);

  it('allows a relative import from a parent folder', async () => {
    await expect(
      rules(
        "import { baseConfig } from '../../configs/eslint-config/base-config.js';\n\nexport const b = baseConfig;\n",
        'tests/nested/demo.js',
      ),
    ).resolves.not.toContain('import-x/no-relative-parent-imports');
  });

  const dirname = 'export const here = __dirname;\n';

  it.each(['vite.config.mjs', 'vitest.config.js', 'electron.vite.config.js'])(
    'allows __dirname in %s, which Vite replaces',
    async (file) => {
      await expect(rules(dirname, file)).resolves.not.toContain(
        'unicorn/prefer-module',
      );
    },
  );

  it('still reports __dirname in other modules', async () => {
    await expect(rules(dirname, 'src/here.mjs')).resolves.toContain(
      'unicorn/prefer-module',
    );
  });

  it('counts electron-vite config imports as development ones', async () => {
    await expect(
      rules(
        "import { defineConfig } from 'eslint';\n\nexport default defineConfig({});\n",
        'electron.vite.config.js',
      ),
    ).resolves.not.toContain('import-x/no-extraneous-dependencies');
  });

  const fixture = `const options = { name: 'a', unread: 1 };

export const { name } = options;
`;

  it.each(['tests/options.test.js', 'e2e/options.spec.js'])(
    'allows a typed fixture with properties %s does not read',
    async (file) => {
      await expect(rules(fixture, file)).resolves.not.toContain(
        'unicorn/no-unused-properties',
      );
    },
  );

  it('still reports unused properties in source files', async () => {
    await expect(rules(fixture, 'src/options.js')).resolves.toContain(
      'unicorn/no-unused-properties',
    );
  });

  it.each([
    '.playwright-mcp/page.yml',
    'playwright-report/data.json',
    'test-results/run/error-context.md',
    'apps/web/.svelte-kit/generated/root.js',
    '.wrangler/tmp/bundle.js',
    '.venv/lib/python3.14/site-packages/pkg/static/app.js',
    '.venv-build/lib/python3.14/site-packages/pkg/README.md',
    'services/api/venv/share/doc/notes.md',
    '.tox/py314/tmp/data.json',
  ])('ignores the tool output %s', async (file) => {
    await expect(
      eslint.isPathIgnored(path.join(import.meta.dirname, '..', file)),
    ).resolves.toBe(true);
  });

  it.each([
    'eslint-config/flat.js',
    'eslint-config-angular/index.js',
    'eslint-config-react/index.js',
    'eslint-config-svelte/index.js',
    'eslint-config-vue/index.js',
  ])(
    'ignores tool output in %s too',
    async (entry) => {
      const { default: framework } = await import(
        /* @vite-ignore */ `../configs/${entry}`
      );
      const linter = new ESLint({
        overrideConfig: framework,
        overrideConfigFile: true,
      });

      await expect(
        linter.isPathIgnored(
          path.join(import.meta.dirname, '..', '.playwright-mcp/page.yml'),
        ),
      ).resolves.toBe(true);
    },
    240_000,
  );
});
