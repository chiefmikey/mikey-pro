import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// A project on another TypeScript major installs it at its root, while
// mikey-pro's own `typescript` dependency sits nested beneath mikey-pro. The
// fallback program must come from the one the parser and the rules use.
describe('typescriptParser TypeScript instance', () => {
  const require = createRequire(import.meta.url);
  const source = path.join(import.meta.dirname, '../configs/eslint-config');
  let root;

  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };

  // A real TypeScript that records which installed copy built a program
  const fakeTypescript = (directory, label) => {
    write(`${directory}/package.json`, '{"main":"index.js"}');
    write(
      `${directory}/index.js`,
      `const real = require(${JSON.stringify(require.resolve('typescript'))});
module.exports = {
  ...real,
  createProgram: (options) =>
    Object.assign(real.createProgram(options), { builtBy: '${label}' }),
};`,
    );
  };

  beforeAll(() => {
    root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'mikey-ts-')));
    fakeTypescript('node_modules/typescript', 'project');
    fakeTypescript('node_modules/mikey-pro/node_modules/typescript', 'nested');
    write('node_modules/@typescript-eslint/parser/package.json', '{}');
    write(
      'node_modules/@typescript-eslint/parser/index.js',
      `exports.version = '0.0.0';
exports.parseForESLint = (code, options) => {
  if (!options.programs) {
    throw new Error('that TSConfig does not include this file');
  }
  return { builtBy: options.programs[0].builtBy };
};`,
    );
    symlinkSync(
      path.dirname(require.resolve('jsonc-eslint-parser/package.json')),
      path.join(root, 'node_modules/jsonc-eslint-parser'),
    );
    write('node_modules/mikey-pro/package.json', '{"type":"module"}');
    mkdirSync(path.join(root, 'node_modules/mikey-pro/eslint-config'));
    for (const name of ['typescriptParser.js', 'typescriptProject.js']) {
      copyFileSync(
        path.join(source, name),
        path.join(root, 'node_modules/mikey-pro/eslint-config', name),
      );
    }
    write('tsconfig.json', '{"include":["src"]}');
    write('outside.ts', 'export const value = 1;\n');
  });

  afterAll(() => {
    rmSync(root, { force: true, recursive: true });
  });

  it('builds the fallback program with the typescript the parser resolves', () => {
    const parser = pathToFileURL(
      path.join(
        root,
        'node_modules/mikey-pro/eslint-config/typescriptParser.js',
      ),
    ).href;
    const output = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `const { parseForESLint } = await import(${JSON.stringify(parser)});
const result = parseForESLint('export const value = 1;', {
  filePath: 'outside.ts',
  tsconfigRootDir: process.cwd(),
});
process.stdout.write(result.builtBy);`,
      ],
      { cwd: root, encoding: 'utf8' },
    );

    expect(output).toBe('project');
  });
});
