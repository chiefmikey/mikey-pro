/**
 * The test framework and Testing Library are those of the linted file's own
 * package, wherever ESLint starts. Detected once from the working directory,
 * a nested Vitest package under a bare root (not a workspace) got Jest style
 * errors when linted from the root and none when linted from its own folder.
 *
 * The config reads process.cwd() at module load, so each start directory is a
 * child process.
 */

import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const rootDir = path.join(import.meta.dirname, '..');
const moduleUrl = (...parts) =>
  pathToFileURL(path.join(rootDir, ...parts)).href;

// Lints the files named on the command line from the working directory and
// prints what the framework plugins report for each.
const runner = String.raw`
const [eslintUrl, configUrl, ...files] = process.argv.slice(2);
const { ESLint } = await import(eslintUrl);
const { default: config } = await import(configUrl);
const eslint = new ESLint({ overrideConfig: config, overrideConfigFile: true });
const results = await eslint.lintFiles(files);
console.log(JSON.stringify(results.map(({ filePath, messages }) => [
  filePath,
  messages
    .filter(({ fatal, ruleId }) => fatal || /^(jest|testing-library)\//.test(ruleId))
    .map(({ fatal, line, message, ruleId }) => (fatal ? message : ruleId + ':' + line))
    .sort(),
])));
`;

const jestStyle = [
  "describe('sum', () => {",
  '  let total;',
  '  beforeEach(() => {',
  '    total = 2;',
  '  });',
  "  it('adds', () => {",
  '    expect(total).toBe(2);',
  '  });',
  '});',
  '',
].join('\n');

const vitestStyle = [
  "import { beforeEach, describe, expect, it } from 'vitest';",
  '',
  jestStyle,
].join('\n');

// A query behind a wrapper module, not awaited
const wrappedQuery = [
  "import { screen } from './test-utils';",
  '',
  "it('finds', () => {",
  "  expect(screen.findByText('a')).toBeDefined();",
  '});',
  '',
].join('\n');

const tsconfig = {
  compilerOptions: {
    module: 'ESNext',
    moduleResolution: 'bundler',
    strict: true,
    target: 'ES2022',
    types: [],
  },
  include: ['**/*'],
};

const fixture = {
  'package.json': { name: 'bare-root', private: true },
  'services/api/package.json': {
    devDependencies: { '@jest/globals': '^30' },
    name: 'api',
  },
  'services/api/src/sum.test.js': jestStyle,
  'services/texts/package.json': {
    devDependencies: { '@testing-library/react': '^16', vitest: '^4' },
    name: 'texts',
  },
  'services/texts/src/dom.test.js': wrappedQuery,
  'services/texts/src/sum.test.js': vitestStyle,
  'services/texts/src/sum.test.ts': vitestStyle,
  'services/texts/tsconfig.json': tsconfig,
  'services/web/package.json': {
    devDependencies: { jest: '^30' },
    name: 'web',
  },
  'services/web/src/dom.test.js': wrappedQuery,
  'services/web/src/sum.test.js': jestStyle,
  'services/web/src/sum.test.ts': jestStyle,
  'services/web/tsconfig.json': tsconfig,
};

const PACKAGES = ['api', 'texts', 'web'];
const sources = Object.keys(fixture).filter((file) => file.includes('/src/'));

let directory;
let fromRoot;
const fromPackage = {};

// Findings per file, keyed by the path below the fixture
const lintFrom = (start, files) => {
  const output = execFileSync(
    process.execPath,
    [
      path.join(directory, 'run.mjs'),
      moduleUrl('node_modules', 'eslint', 'lib', 'api.js'),
      moduleUrl('configs', 'eslint-config', 'index.js'),
      ...files.map((file) => path.join(directory, file)),
    ],
    {
      cwd: path.join(directory, start),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    },
  );
  return Object.fromEntries(
    JSON.parse(output.trim().split('\n').at(-1)).map(([filePath, found]) => [
      path.relative(directory, filePath).split(path.sep).join('/'),
      found,
    ]),
  );
};

const rulesFound = (file) =>
  new Set(fromRoot[file].map((finding) => finding.split(':')[0]));

beforeAll(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'mikey-pro-per-file-'));
  for (const [relative, content] of Object.entries(fixture)) {
    const filePath = path.join(directory, relative);
    mkdirSync(path.dirname(filePath), { recursive: true });
    writeFileSync(
      filePath,
      typeof content === 'string' ? content : JSON.stringify(content),
    );
  }
  writeFileSync(path.join(directory, 'run.mjs'), runner);
  // The temporary directory may be a symlink, which ESLint resolves.
  directory = realpathSync(directory);

  fromRoot = lintFrom('.', sources);
  for (const name of PACKAGES) {
    fromPackage[name] = lintFrom(
      `services/${name}`,
      sources.filter((file) => file.startsWith(`services/${name}/`)),
    );
  }
}, 600_000);

afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('detection follows the linted file, not the start directory', () => {
  it.each(PACKAGES)(
    'reports the same from the root and from services/%s',
    (name) => {
      for (const [file, found] of Object.entries(fromPackage[name])) {
        expect([file, fromRoot[file]]).toStrictEqual([file, found]);
      }
    },
  );

  it.each(['js', 'ts'])(
    'keeps Jest style rules off a nested Vitest package (.test.%s)',
    (extension) => {
      expect(
        fromRoot[`services/texts/src/sum.test.${extension}`],
      ).toStrictEqual([]);
    },
  );

  it.each(['js', 'ts'])(
    'keeps them on for a nested Jest package (.test.%s)',
    (extension) => {
      const found = rulesFound(`services/web/src/sum.test.${extension}`);

      expect(found).toContain('jest/no-hooks');
      // Declares `jest` only, so the '@jest/globals' import must not be asked
      expect(found).not.toContain('jest/prefer-importing-jest-globals');
    },
  );

  it("asks for the import only where '@jest/globals' is declared", () => {
    expect(rulesFound('services/api/src/sum.test.js')).toContain(
      'jest/prefer-importing-jest-globals',
    );
  });

  it('checks wrapper modules only in the package using Testing Library', () => {
    expect(rulesFound('services/texts/src/dom.test.js')).toContain(
      'testing-library/await-async-queries',
    );
    expect(rulesFound('services/web/src/dom.test.js')).not.toContain(
      'testing-library/await-async-queries',
    );
  });
});
