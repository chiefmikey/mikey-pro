import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  classify,
  compare,
  exitCode,
  format,
  lockedVersions,
  normalizeUrl,
  oldEslint,
  sweep,
} from '../scripts/pickup-sweep.mjs';

const script = path.resolve(import.meta.dirname, '../scripts/pickup-sweep.mjs');

const run = (cwd, ...arguments_) =>
  execFileSync(
    'git',
    [
      '-c',
      'maintenance.auto=false',
      '-c',
      'gc.auto=0',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      ...arguments_,
    ],
    { cwd, stdio: 'pipe' },
  );

const lockText = (version, extra = {}) =>
  JSON.stringify({
    packages: { '': {}, 'node_modules/mikey-pro': { version }, ...extra },
  });

const eslint = (version) => ({ 'node_modules/eslint': { version } });

let base;
let root;

beforeEach(async () => {
  base = await mkdtemp(path.join(os.tmpdir(), 'pickup-sweep-test-'));
  root = path.join(base, 'dev');
  await mkdir(root);
});

afterEach(async () => {
  await rm(base, { force: true, recursive: true });
});

const commit = async (repo, text) => {
  await writeFile(path.join(repo, 'package-lock.json'), text);
  run(repo, 'add', 'package-lock.json');
  run(repo, 'commit', '-qm', 'lock');
};

const clone = (origin, name) => {
  const repo = path.join(root, name);
  run(base, 'clone', '-q', origin, repo);
  return repo;
};

// A bare origin holding `text` on main, and one checkout of it under the root.
const project = async (name, text) => {
  const origin = path.join(base, `${name}.git`);
  run(base, 'init', '-q', '--bare', '-b', 'main', origin);
  const repo = clone(origin, name);
  run(repo, 'checkout', '-q', '-B', 'main');
  await commit(repo, text);
  run(repo, 'push', '-q', 'origin', 'main');
  return { origin, repo };
};

// Moves origin's main without the checkout under the root hearing about it.
const pushElsewhere = async (origin, text) => {
  const other = path.join(base, 'other');
  run(base, 'clone', '-q', origin, other);
  await commit(other, text);
  run(other, 'push', '-q', 'origin', 'main');
};

const cli = (...arguments_) =>
  spawnSync(process.execPath, [script, '--root', root, ...arguments_], {
    encoding: 'utf8',
  });

describe('pure parts', () => {
  it('compares versions as numbers and ignores a prerelease', () => {
    expect(compare('10.3.9', '10.3.15')).toBe(-1);
    expect(compare('10.10.0', '10.9.9')).toBe(1);
    expect(compare('10.3.15-beta.1', '10.3.15')).toBe(0);
    expect(classify([{ version: '10.3.9' }], {}).status).toBe('behind');
    expect(classify([{ version: '10.3.15' }], {}).status).toBe('current');
  });

  it('reads nested copies and scoped packages, skipping links', () => {
    const text = lockText('10.3.20', {
      'node_modules/@mikey-pro/linked': { link: true },
      'node_modules/a/node_modules/@mikey-pro/eslint-config': {
        version: '10.3.4',
      },
      'node_modules/not-mikey-pro': { version: '1.0.0' },
    });

    expect(lockedVersions(text)).toStrictEqual([
      { name: 'mikey-pro', version: '10.3.20' },
      { name: '@mikey-pro/eslint-config', version: '10.3.4' },
    ]);
    expect(classify(lockedVersions(text), {}).status).toBe('behind');
  });

  it('refuses a lockfile it cannot see into', () => {
    expect(() =>
      lockedVersions('{"dependencies":{"mikey-pro":{"version":"1.0.0"}}}'),
    ).toThrow('packages');
  });

  it('gives every spelling of a remote one key', () => {
    const keys = [
      'git@github.com:Owner/app.git',
      'https://github.com/owner/app',
      'ssh://git@github.com:22/owner/app.git/',
    ].map((url) => normalizeUrl(url));

    expect(new Set(keys)).toStrictEqual(new Set(['github.com/owner/app']));
  });

  it('flags an ESLint below 10 at the root, even with a 10 nested', () => {
    const text = lockText('10.4.0', {
      ...eslint('9.39.5'),
      'node_modules/mikey-pro/node_modules/eslint': { version: '10.17.0' },
    });

    expect(oldEslint(text)).toStrictEqual([
      { path: 'node_modules/eslint', version: '9.39.5' },
    ]);
  });

  it('accepts ESLint 10, no ESLint, and repos without our ESLint rules', () => {
    const noRules = JSON.stringify({
      packages: {
        '': {},
        'node_modules/@mikey-pro/prettier-config': { version: '10.4.0' },
        'node_modules/@mikey-pro/ruff-config': { version: '10.4.0' },
        'node_modules/@mikey-pro/stylelint-config': { version: '10.4.0' },
        ...eslint('9.39.5'),
      },
    });

    expect(oldEslint(lockText('10.4.0', eslint('10.0.0')))).toStrictEqual([]);
    expect(oldEslint(lockText('10.4.0'))).toStrictEqual([]);
    expect(oldEslint(noRules)).toStrictEqual([]);
  });

  it('judges each workspace by the ESLint it resolves', () => {
    const uses = { devDependencies: { '@mikey-pro/eslint-config-react': '*' } };
    const workspaces = (rootVersion, ownVersion) =>
      JSON.stringify({
        packages: {
          '': {},
          'node_modules/@mikey-pro/eslint-config-react': { version: '10.4.0' },
          ...eslint(rootVersion),
          'packages/hoisted': uses,
          'packages/own': uses,
          'packages/own/node_modules/eslint': { version: ownVersion },
          'packages/unrelated': {},
          'packages/unrelated/node_modules/eslint': { version: '8.57.0' },
        },
      });

    expect(oldEslint(workspaces('10.0.0', '10.0.0'))).toStrictEqual([]);
    expect(oldEslint(workspaces('10.0.0', '9.39.5'))).toStrictEqual([
      { path: 'packages/own/node_modules/eslint', version: '9.39.5' },
    ]);
    expect(oldEslint(workspaces('9.39.5', '10.0.0'))).toStrictEqual([
      { path: 'node_modules/eslint', version: '9.39.5' },
    ]);
  });

  it('fails on a behind repo only from the deadline on', () => {
    const results = [{ errors: [], repo: 'a', verdict: { status: 'behind' } }];
    const deadline = '2026-06-15';

    expect(exitCode(results)).toBe(0);
    expect(exitCode(results, { deadline, today: '2026-06-14' })).toBe(0);
    expect(exitCode(results, { deadline, today: '2026-06-15' })).toBe(1);
    expect(exitCode(results, { deadline, today: '2026-06-16' })).toBe(1);
  });
});

describe('sweep', () => {
  it('says current when only the working tree is old', async () => {
    const { origin } = await project('app', lockText('10.3.4'));
    await pushElsewhere(origin, lockText('10.3.20'));

    const results = await sweep({ root });

    expect(results[0].verdict.status).toBe('current');
    expect(format(results)).toBe(
      '1 current, 0 behind, 0 defective, 0 unread, 0 ignored, 0 old-eslint',
    );
  });

  it('says behind when only the working tree is new', async () => {
    const { repo } = await project('app', lockText('10.3.4'));
    await writeFile(path.join(repo, 'package-lock.json'), lockText('10.3.20'));

    expect(format(await sweep({ root }))).toBe(
      'BEHIND app: mikey-pro@10.3.4 (package-lock.json)\n0 current, 1 behind, 0 defective, 0 unread, 0 ignored, 0 old-eslint',
    );
  });

  it('exits 1 for a defective version with no deadline, unless ignored', async () => {
    await project('app', lockText('10.3.13'));
    await project('fine', lockText('10.3.20'));

    const found = cli();

    expect(found.status).toBe(1);
    expect(found.stdout).toContain('DEFECTIVE app: mikey-pro@10.3.13');

    const ignored = cli('--ignore', 'app');

    expect(ignored.status).toBe(0);
    expect(ignored.stdout).toBe(
      '1 current, 0 behind, 0 defective, 0 unread, 1 ignored, 0 old-eslint\n',
    );
  });

  it('exits 1 and names the lockfile for an old ESLint beside a current mikey-pro', async () => {
    await project('app', lockText('10.3.20', eslint('9.39.5')));

    const { status, stdout } = cli();

    expect(status).toBe(1);
    expect(stdout).toBe(
      'OLD-ESLINT app: eslint@9.39.5 (package-lock.json)\n1 current, 0 behind, 0 defective, 0 unread, 0 ignored, 1 old-eslint\n',
    );
  });

  it('counts two clones and a worktree of one origin once', async () => {
    const { origin, repo } = await project('app', lockText('10.3.4'));
    clone(origin, 'app-copy');
    run(repo, 'worktree', 'add', '-q', path.join(root, 'app-tree'), '-b', 'x');

    const results = await sweep({ root });

    expect(results.map((result) => result.repo)).toStrictEqual(['app']);
  });

  it('leaves out mikey-pro itself and repos without it', async () => {
    await project('mikey-pro', lockText('10.3.4'));
    await project('plain', JSON.stringify({ packages: {} }));

    const results = await sweep({ root });

    expect(results.map((result) => result.repo)).toStrictEqual(['plain']);
    expect(format(results)).toBe(
      '0 current, 0 behind, 0 defective, 0 unread, 0 ignored, 0 old-eslint',
    );
    expect(exitCode(results)).toBe(0);
  });

  it('reads the last fetched ref and says STALE when the fetch fails', async () => {
    const { origin } = await project('app', lockText('10.3.4'));
    await rm(origin, { force: true, recursive: true });

    const output = format(await sweep({ root }));

    expect(output).toContain('STALE app');
    expect(output).toContain('BEHIND app');
  });

  it('reports an unreadable lockfile as UNREAD and exits 2', async () => {
    await project('app', '{ broken');

    const { status, stdout } = cli();

    expect(status).toBe(2);
    expect(stdout).toContain('UNREAD app: package-lock.json:');
    expect(stdout).toContain('0 current, 0 behind, 0 defective, 1 unread');
  });

  it('does not read the local branch when the remote was never fetched', async () => {
    const repo = path.join(root, 'app');
    await mkdir(repo);
    run(repo, 'init', '-q', '-b', 'main');
    await commit(repo, lockText('10.3.20'));
    run(repo, 'remote', 'add', 'origin', path.join(base, 'gone'));

    const results = await sweep({ root });

    expect(results[0].errors).toStrictEqual([
      'no default branch found on origin',
    ]);
    expect(exitCode(results)).toBe(2);
  });

  it('exits 2 on an empty root', () => {
    expect(cli().status).toBe(2);
  });

  it.each([
    ['--nope'],
    ['--min', '10.3'],
    ['--deadline', '2026-02-30'],
    ['--deadline', 'soon'],
  ])('exits 2 with a message for %s %s', async (...arguments_) => {
    await project('app', lockText('10.3.20'));

    const { status, stderr } = cli(...arguments_);

    expect(status).toBe(2);
    expect(stderr).toContain('pickup-sweep:');
  });
});
