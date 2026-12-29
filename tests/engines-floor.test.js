/**
 * Every package a consumer gets from us must run on the Node version we
 * declare. A caret range on a dependency lets a later patch raise its floor
 * (eslint-plugin-compat 7.0.2 needs Node 22), so this resolves what a fresh
 * install would pick today and reads each package's engines from the lockfile.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

const semver = createRequire(import.meta.url)('semver');

const rootDir = path.join(import.meta.dirname, '..');
const packageDirs = [
  'configs',
  'configs/eslint-config',
  'configs/eslint-config-angular',
  'configs/eslint-config-react',
  'configs/eslint-config-svelte',
  'configs/eslint-config-vue',
  'configs/prettier-config',
  'configs/stylelint-config',
  'configs/ruff-config',
];

const manifest = (dir) =>
  JSON.parse(readFileSync(path.join(rootDir, dir, 'package.json'), 'utf8'));

const floor = semver.minVersion(manifest('configs').engines.node).version;

describe('declared Node floor', () => {
  let work;
  let installed;

  beforeAll(() => {
    work = mkdtempSync(path.join(tmpdir(), 'mikey-pro-engines-'));
    const dependencies = {};
    for (const dir of packageDirs) {
      const [packed] = JSON.parse(
        execFileSync('npm', ['pack', '--json', '--pack-destination', work], {
          cwd: path.join(rootDir, dir),
          stdio: 'pipe',
        }),
      );
      dependencies[manifest(dir).name] = `file:./${packed.filename}`;
    }
    writeFileSync(
      path.join(work, 'package.json'),
      JSON.stringify({
        dependencies,
        // The framework configs depend on the mikey-pro being tested, not on
        // the one already in the registry.
        overrides: { 'mikey-pro': '$mikey-pro' },
        private: true,
      }),
    );
    execFileSync(
      'npm',
      [
        'install',
        '--package-lock-only',
        '--package-lock=true',
        '--ignore-scripts',
        // `npm test` hands this repo's legacy-peer-deps setting down, which
        // would leave every peer (eslint, stylelint) out of the check.
        '--legacy-peer-deps=false',
      ],
      { cwd: work, stdio: 'pipe' },
    );
    installed = Object.entries(
      JSON.parse(readFileSync(path.join(work, 'package-lock.json'), 'utf8'))
        .packages,
    ).filter(([location]) => location);
  }, 600_000);

  afterAll(() => {
    rmSync(work, { force: true, recursive: true });
  });

  it('is the same in every published package', () => {
    for (const dir of packageDirs) {
      const range = manifest(dir).engines?.node;
      if (range) {
        expect(semver.minVersion(range).version, dir).toBe(floor);
      }
    }
  });

  it('is enough for every package in a fresh production install', () => {
    // Guards against an empty or partial resolution passing by default.
    expect(installed.length).toBeGreaterThan(200);

    const tooNew = installed
      .filter(([, entry]) => entry.engines?.node)
      .filter(([, entry]) => !semver.satisfies(floor, entry.engines.node))
      .map(
        ([location, entry]) =>
          `${location}@${entry.version} needs node ${entry.engines.node}`,
      );

    expect(tooNew).toEqual([]);
  });
});
