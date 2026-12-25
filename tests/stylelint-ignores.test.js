import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import stylelint from 'stylelint';

const config = path.resolve(
  import.meta.dirname,
  '../configs/stylelint-config/index.js',
);

// A consumer extends the shared config, so its ignores have to reach through.
describe('stylelint and tool output', () => {
  let directory;

  beforeAll(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'stylelint-ignores-'));
    for (const folder of [
      '.playwright-mcp',
      '.venv-build',
      'playwright-report',
      'src',
      'venv',
    ]) {
      await mkdir(path.join(directory, folder));
      await writeFile(
        path.join(directory, folder, 'page.css'),
        'a { color: red; }\n',
      );
    }
  }, 240_000);

  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('lints only what the project wrote', async () => {
    const { results } = await stylelint.lint({
      allowEmptyInput: true,
      config: { extends: [config] },
      configBasedir: directory,
      cwd: directory,
      files: '**/*.css',
    });
    const linted = results
      .filter((result) => !result.ignored)
      .map((result) => path.relative(directory, result.source));

    expect(
      linted.map((name) => path.basename(path.dirname(name))),
    ).toStrictEqual(['src']);
  }, 240_000);
});
