// The replay is what says a fixable rule is safe to release, so it has to name a
// file its fix breaks, and it must not write to the project it reads.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

const script = path.join(import.meta.dirname, '../scripts/fix-replay.mjs');
const repo = mkdtempSync(path.join(tmpdir(), 'fix-replay-'));

// Drops the last character of the file: the closing brace.
const BREAKING_CONFIG = `export default [{
  plugins: { test: { rules: { cut: {
    meta: { fixable: 'code' },
    create: (context) => ({ Program: (node) => {
      const end = context.sourceCode.text.trimEnd().length;
      if (context.sourceCode.text[end - 1] === '}') {
        context.report({ node, message: 'cut', fix: (f) => f.removeRange([end - 1, end]) });
      }
    } }),
  } } } },
  rules: { 'test/cut': 'error' },
}];
`;
const SOURCE = 'export const read = () => {\n  return 1;\n}\n';

writeFileSync(path.join(repo, 'eslint.config.mjs'), BREAKING_CONFIG);
writeFileSync(path.join(repo, 'read.js'), SOURCE);
execFileSync('git', ['-C', repo, 'init', '-q']);
execFileSync('git', ['-C', repo, 'add', 'read.js']);

afterAll(() => {
  rmSync(repo, { force: true, recursive: true });
});

// Reports only when the config is loaded from inside the repo.
const LOCATED_CONFIG = `import { realpathSync } from 'node:fs';
if (process.cwd() !== realpathSync(import.meta.dirname)) {
  throw new Error('loaded from elsewhere');
}
export default [{ languageOptions: { parser: { parse: () => {
  throw new Error('unreadable');
} } } }];
`;

describe('fix replay', () => {
  it('names a file the fix stops from parsing, and leaves it as it was', () => {
    const { status, stdout } = spawnSync(
      process.execPath,
      [script, '--config', path.join(repo, 'eslint.config.mjs'), repo],
      { encoding: 'utf8' },
    );

    expect(JSON.parse(stdout)).toMatchObject({ broken: ['read.js'], files: 1 });
    expect(status).toBe(1);
    expect(readFileSync(path.join(repo, 'read.js'), 'utf8')).toBe(SOURCE);
  });

  it('runs inside the repo, and names a file it could not lint', () => {
    writeFileSync(path.join(repo, 'located.config.mjs'), LOCATED_CONFIG);
    const { status, stdout } = spawnSync(
      process.execPath,
      [script, '--config', path.join(repo, 'located.config.mjs'), repo],
      { cwd: import.meta.dirname, encoding: 'utf8' },
    );

    expect(JSON.parse(stdout)).toMatchObject({
      broken: [],
      unchecked: ['read.js'],
    });
    expect(status).toBe(1);
  });
});
