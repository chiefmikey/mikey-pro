import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ESLint } from 'eslint';
import { check, resolveConfig } from 'prettier';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import mikeyProConfig from '../configs/eslint-config/index.js';

const rootDir = path.join(import.meta.dirname, '..');
const sharedConfig = path.join(rootDir, 'configs/prettier-config/index.js');

// Files npm writes are `JSON.stringify(value, null, 2)`: every array is spread
// over lines. The shared config forced the `json` parser on them, which joins
// short arrays, so `npm install` and the formatter kept undoing each other.
describe('package files written by npm', () => {
  let project;

  const npm = (...args) =>
    execFileSync('npm', args, { cwd: project, stdio: 'pipe' });
  const read = (file) => readFileSync(path.join(project, file), 'utf8');
  const passes = async (file, content) => {
    const filepath = path.join(project, file);
    const options = await resolveConfig(filepath);
    return check(content, { ...options, filepath });
  };

  beforeAll(() => {
    project = mkdtempSync(path.join(tmpdir(), 'mikey-pro-package-files-'));
    writeFileSync(
      path.join(project, 'prettier.config.mjs'),
      `export { default } from '${pathToFileURL(sharedConfig).href}';\n`,
    );
    mkdirSync(path.join(project, 'native'));
    writeFileSync(
      path.join(project, 'native/package.json'),
      JSON.stringify({
        cpu: ['arm64', 'x64'],
        name: 'native',
        os: ['darwin', 'linux'],
        version: '1.0.0',
      }),
    );
    // npm keeps the indentation it finds, so start from an indented file
    writeFileSync(
      path.join(project, 'package.json'),
      `${JSON.stringify({ name: 'consumer', version: '1.0.0' }, null, 2)}\n`,
    );
    npm('pkg', 'set', 'keywords[0]=alpha', 'keywords[1]=beta');
    npm('pkg', 'set', 'dependencies.native=file:./native');
    npm(
      'install',
      '--package-lock-only',
      '--package-lock=true',
      '--offline',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
    );
  });

  afterAll(() => {
    rmSync(project, { force: true, recursive: true });
  });

  it.each(['package.json', 'package-lock.json'])(
    'accepts %s as npm wrote it',
    async (file) => {
      const written = read(file);

      expect(written).toMatch(/\[\n\s+"/u);
      await expect(passes(file, written)).resolves.toBe(true);
    },
  );

  it('accepts npm-shrinkwrap.json as npm wrote it', async () => {
    await expect(
      passes('npm-shrinkwrap.json', read('package-lock.json')),
    ).resolves.toBe(true);
  });

  it('reports no prettier/prettier finding on package.json', async () => {
    const eslint = new ESLint({
      baseConfig: mikeyProConfig,
      cwd: rootDir,
      overrideConfigFile: true,
    });
    const [result] = await eslint.lintText(read('package.json'), {
      filePath: path.join(rootDir, 'package.json'),
    });

    expect(
      result.messages.filter(({ ruleId }) => ruleId === 'prettier/prettier'),
    ).toStrictEqual([]);
  });

  // Dropping the `*.json` override instead would put trailing commas in these
  it('still formats other JSON files with the json parser', async () => {
    const options = await resolveConfig(path.join(project, 'tsconfig.json'));

    expect(options.parser).toBe('json');
  });
});
