/**
 * Every package a consumer gets from us must run on the lowest Node of each
 * branch of the range we declare. A caret range on a dependency lets a later
 * patch raise its floor, so this resolves what a fresh install would pick today
 * and reads each package's engines from the lockfile. The same lockfiles show
 * which ESLint major lands at the root of node_modules.
 *
 * Each install is resolved on its own, as a consumer types it. Installing all
 * our packages together lets an exact pin in one hoist to where eslint and
 * stylelint share it, which hides what they get without it.
 */

import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const semver = createRequire(import.meta.url)('semver');
const run = promisify(execFile);

const rootDir = path.join(import.meta.dirname, '..');
const frameworks = ['angular', 'react', 'svelte', 'vue'].map(
  (name) => `eslint-config-${name}`,
);
const packageDirs = [
  'configs',
  'configs/eslint-config',
  ...frameworks.map((name) => `configs/${name}`),
  'configs/prettier-config',
  'configs/stylelint-config',
  'configs/ruff-config',
];

const manifest = (dir) =>
  JSON.parse(readFileSync(path.join(rootDir, dir, 'package.json'), 'utf8'));

const declared = manifest('configs').engines.node;
const floors = declared
  .split('||')
  .map((range) => semver.minVersion(range).version);

// The documented install commands, and each framework package on top of the
// full one
const tools = ['eslint@^10', 'prettier', 'stylelint'];
const installs = [
  ['mikey-pro', ...tools],
  ...frameworks.flatMap((name) => [
    ['mikey-pro', `@mikey-pro/${name}`, ...tools],
    [`@mikey-pro/${name}`, 'eslint@^10', 'prettier'],
  ]),
  // What a user gets who leaves the ESLint version to npm. The React plugins
  // only accept ESLint 9 as a peer, which pulls an unpinned install down to it.
  ['@mikey-pro/eslint-config-react', 'eslint', 'prettier'],
  ['@mikey-pro/eslint-config-react'],
  ['@mikey-pro/eslint-config', 'eslint@^10', 'prettier'],
  ['@mikey-pro/stylelint-config', 'stylelint'],
  ['@mikey-pro/prettier-config', 'prettier'],
  ['@mikey-pro/ruff-config'],
].map((names) => [names.join(' '), names]);

// A tool named without a version takes the range we declare, except ESLint,
// where `npm install eslint` accepts any version.
const toolRanges = { ...manifest('configs').peerDependencies, eslint: '*' };

// 'eslint@^10' is ['eslint', '^10']; the @ of a scope is not a separator
const parseSpec = (spec) => {
  const at = spec.lastIndexOf('@');
  return at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec];
};

const pack = async (dir, work) => {
  const { stdout } = await run(
    'npm',
    ['pack', '--json', '--pack-destination', work],
    { cwd: path.join(rootDir, dir) },
  );
  const [packed] = JSON.parse(stdout);
  return [manifest(dir).name, `file:${path.join(work, packed.filename)}`];
};

const resolveInstall = async (names, ours, work) => {
  const cwd = mkdtempSync(path.join(work, 'consumer-'));
  const dependencies = Object.fromEntries(
    names
      .map((spec) => parseSpec(spec))
      .map(([name, range]) => [name, range ?? ours[name] ?? toolRanges[name]]),
  );
  writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({
      dependencies,
      // The framework configs depend on the mikey-pro being tested, not on the
      // one already in the registry.
      overrides: {
        'mikey-pro': dependencies['mikey-pro']
          ? '$mikey-pro'
          : ours['mikey-pro'],
      },
      private: true,
    }),
  );
  await run(
    'npm',
    [
      'install',
      '--package-lock-only',
      '--package-lock=true',
      '--ignore-scripts',
      '--no-audit',
      // `npm test` hands this repo's legacy-peer-deps setting down, which
      // would leave every peer (eslint, stylelint) out of the check.
      '--legacy-peer-deps=false',
    ],
    { cwd },
  );
  return JSON.parse(readFileSync(path.join(cwd, 'package-lock.json'), 'utf8'))
    .packages;
};

describe('declared Node floor', () => {
  let work;
  let resolved;

  beforeAll(async () => {
    work = mkdtempSync(path.join(tmpdir(), 'mikey-pro-engines-'));
    const ours = Object.fromEntries(
      await Promise.all(packageDirs.map((dir) => pack(dir, work))),
    );
    resolved = Object.fromEntries(
      await Promise.all(
        installs.map(async ([command, names]) => [
          command,
          await resolveInstall(names, ours, work),
        ]),
      ),
    );
  }, 600_000);

  afterAll(() => {
    rmSync(work, { force: true, recursive: true });
  });

  it('is the same in every published package', () => {
    for (const dir of ['.', ...packageDirs]) {
      const range = manifest(dir).engines?.node;
      if (range) {
        expect(range, dir).toBe(declared);
      }
    }
  });

  it.each(installs)('is enough for: npm install %s', (command, names) => {
    const packages = resolved[command];

    // Guards against an empty or partial resolution passing by default
    for (const spec of names) {
      const [name] = parseSpec(spec);
      expect(packages[`node_modules/${name}`]).toBeDefined();
    }

    const tooNew = Object.entries(packages)
      .filter(([location, entry]) => location && entry.engines?.node)
      .flatMap(([location, entry]) =>
        floors
          .filter((floor) => !semver.satisfies(floor, entry.engines.node))
          .map(
            (floor) =>
              `${location}@${entry.version} needs node ${entry.engines.node}, not met by ${floor}`,
          ),
      );

    expect(tooNew).toEqual([]);
  });

  const bringsEslint = installs.filter(([, names]) =>
    names.some((name) => /mikey-pro$|eslint/u.test(parseSpec(name)[0])),
  );

  it.each(bringsEslint)(
    'puts ESLint 10 at the root: npm install %s',
    (command) => {
      const eslint = resolved[command]['node_modules/eslint'];

      expect(eslint?.version).toMatch(/^10\./u);
    },
  );
});
