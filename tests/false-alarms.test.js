import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { ESLint } from 'eslint';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import mikeyProConfig from '../configs/eslint-config/index.js';

/**
 * The false alarms a re-lint of 41 repositories found on 10.3.21, each beside
 * the case the same rule must keep reporting. Everything lints a throwaway
 * project through the shipped config.
 */
let project;

const write = (file, text) => {
  mkdirSync(dirname(join(project, file)), { recursive: true });
  writeFileSync(join(project, file), text);
};

const linter = () =>
  new ESLint({
    cwd: project,
    overrideConfig: [
      ...mikeyProConfig,
      {
        files: ['**/*.{ts,tsx,mts,cts}'],
        languageOptions: { parserOptions: { tsconfigRootDir: project } },
      },
    ],
    overrideConfigFile: true,
  });

const lint = async (file, text) => {
  write(file, text);
  const [result] = await linter().lintFiles([file]);
  return result.messages;
};

const rulesFor = async (file, text) => {
  const messages = await lint(file, text);
  return messages.map((message) => message.ruleId);
};

beforeAll(() => {
  project = realpathSync(mkdtempSync(join(tmpdir(), 'mikey-pro-alarms-')));
  write(
    'package.json',
    JSON.stringify({
      devDependencies: { 'dev-tool': '1.0.0' },
      name: 'sample',
      type: 'module',
    }),
  );
  write(
    'node_modules/dev-tool/package.json',
    JSON.stringify({ main: 'index.js', name: 'dev-tool', version: '1.0.0' }),
  );
  write('node_modules/dev-tool/index.js', 'module.exports = {};\n');
  // Installed (hoisted) but declared nowhere.
  write(
    'node_modules/absent/package.json',
    JSON.stringify({ main: 'index.js', name: 'absent', version: '1.0.0' }),
  );
  write('node_modules/absent/index.js', 'module.exports = {};\n');
  write(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: { strict: true, target: 'ES2022' },
      include: ['src'],
    }),
  );
});

afterAll(() => {
  rmSync(project, { force: true, recursive: true });
});

describe('devDependencies in tool config files', () => {
  const rule = 'import-x/no-extraneous-dependencies';
  const reExport = "export { default } from 'dev-tool';\n";

  it.each([
    'eslint.config.js',
    'prettier.config.js',
    'postcss.config.cjs',
    'webpack.config.ts',
    'webpack.prod.config.js',
    'tsup.config.ts',
    'esbuild.mjs',
    'web/eslint.config.js',
  ])('allows them in %s', async (file) => {
    await expect(rulesFor(file, reExport)).resolves.not.toContain(rule);
  });

  it.each(['src/index.js', 'src/app.config.ts', 'app.ts'])(
    'still reports them in %s',
    async (file) => {
      await expect(rulesFor(file, reExport)).resolves.toContain(rule);
    },
  );

  it('still reports an undeclared package in a config file', async () => {
    await expect(
      rulesFor('eslint.config.js', "export { default } from 'absent';\n"),
    ).resolves.toContain(rule);
  });
});

describe('browser compatibility in Node code', () => {
  const code = 'export const url = new URL(globalThis.name);\n';

  it.each([
    'server/src/page.js',
    'apps/api/src/config.js',
    'scripts/check.mjs',
    'web/scripts/check.mjs',
    'test/page.js',
    'src/page.test.js',
    'vite.config.js',
  ])('is not checked in %s', async (file) => {
    await expect(rulesFor(file, code)).resolves.not.toContain('compat/compat');
  });

  it.each([
    'src/main.js',
    'src/api/client.js',
    'src/scripts/menu.js',
    'public/scripts/menu.js',
  ])('is still checked in %s', async (file) => {
    await expect(rulesFor(file, code)).resolves.toContain('compat/compat');
  });
});

describe('GitHub flavoured Markdown', () => {
  const rule = 'markdown/no-missing-label-refs';

  it.each([
    ['a task list', '# T\n\n- [x] done\n- [ ] open\n'],
    [
      'table cells',
      '# T\n\n| Key | Next |\n| --- | --- |\n| Cmd+[ | Cmd+] |\n',
    ],
  ])('reads %s as GitHub does', async (_name, text) => {
    await expect(rulesFor('notes.md', text)).resolves.not.toContain(rule);
  });

  it('still reports a label with no definition', async () => {
    await expect(
      rulesFor('notes.md', '# T\n\nSee [the guide][missing].\n'),
    ).resolves.toContain(rule);
  });
});

describe('type names in TypeScript files', () => {
  it('does not report a type namespace as undefined', async () => {
    await expect(
      rulesFor('src/timer.ts', 'export const timers: NodeJS.Timeout[] = [];\n'),
    ).resolves.not.toContain('no-undef');
  });

  it('still reports an undefined name in JavaScript', async () => {
    await expect(
      rulesFor('src/timer.js', 'export const timer = absent;\n'),
    ).resolves.toContain('no-undef');
  });
});

describe('TypeScript files outside the tsconfig include', () => {
  const floating =
    'const wait = async (): Promise<void> => {};\nwait();\nexport {};\n';

  it.each([
    'test/handler.test.ts',
    'vitest.config.ts',
    'e2e/journeys.e2e.ts',
    'scripts/build.ts',
  ])('lints %s with type information', async (file) => {
    const messages = await lint(file, floating);

    expect(messages.filter((message) => message.fatal)).toStrictEqual([]);
    expect(messages.map((message) => message.ruleId)).toContain(
      '@typescript-eslint/no-floating-promises',
    );
  });

  it('lints the given text rather than the copy on disk', async () => {
    write('test/unsaved.ts', 'export {};\n');
    const [result] = await linter().lintText(floating, {
      filePath: join(project, 'test/unsaved.ts'),
    });

    expect(result.messages.map((message) => message.ruleId)).toContain(
      '@typescript-eslint/no-floating-promises',
    );
  });

  it('still reports a syntax error there', async () => {
    const messages = await lint('test/broken.ts', 'const = ;\n');

    expect(messages.some((message) => message.fatal)).toBe(true);
  });
});
