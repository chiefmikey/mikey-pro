import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { npm, runRecipe } from '../scripts/audit-fix.mjs';
import { buildPlan, buildRecipe, outdated } from '../scripts/pickup-plan.mjs';

const scripts = path.resolve(import.meta.dirname, '../scripts');
const TO = '10.3.21';

const node = (script, ...arguments_) =>
  spawnSync(process.execPath, [path.join(scripts, script), ...arguments_], {
    encoding: 'utf8',
  });

const git = (cwd, ...arguments_) =>
  execFileSync(
    'git',
    ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...arguments_],
    { cwd, encoding: 'utf8', stdio: 'pipe' },
  );

// Its own identity and no hooks: audit-ship commits with the repo's settings.
const initRepo = (repo) => {
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.name', 't');
  git(repo, 'config', 'user.email', 't@example.com');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'config', 'core.hooksPath', '/dev/null');
};

const commitAll = (repo) => {
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'init');
};

const writeJson = async (file, data) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2));
};

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

const root = (manifest) => ({ manifest, workspace: '' });
const lockOf = (packages) => ({ lockfileVersion: 3, packages });
const locked = (version) => ({ version });

describe('buildRecipe', () => {
  it('installs the declared package at the target, removing nothing', () => {
    const manifest = { devDependencies: { 'mikey-pro': '^10.3.4' } };

    expect(buildRecipe([root(manifest)], TO)).toStrictEqual({
      commands: [['install', '-D', 'mikey-pro@10.3.21']],
      specs: ['mikey-pro@10.3.21'],
    });
  });

  it('keeps each package in the section that declares it', () => {
    const manifest = {
      dependencies: { '@mikey-pro/prettier-config': '~10.3.0' },
      devDependencies: {
        '@mikey-pro/eslint-config': '10.3.4',
        '@mikey-pro/ruff-config': '>=10',
        lodash: '^4',
      },
    };

    expect(buildRecipe([root(manifest)], TO).commands).toStrictEqual([
      ['install', '--save-prod', '@mikey-pro/prettier-config@10.3.21'],
      [
        'install',
        '-D',
        '@mikey-pro/eslint-config@10.3.21',
        '@mikey-pro/ruff-config@10.3.21',
      ],
    ]);
  });

  it('installs each workspace with -w', () => {
    const manifests = [
      root({ devDependencies: { 'mikey-pro': '^10.3.4' } }),
      { manifest: { dependencies: { lodash: '^4' } }, workspace: 'lib' },
      {
        manifest: {
          devDependencies: { '@mikey-pro/eslint-config': '^10.3.4' },
        },
        workspace: 'packages/api',
      },
    ];

    expect(buildRecipe(manifests, TO).commands).toStrictEqual([
      ['install', '-D', 'mikey-pro@10.3.21'],
      [
        'install',
        '-D',
        '@mikey-pro/eslint-config@10.3.21',
        '-w',
        'packages/api',
      ],
    ]);
  });
});

describe('buildRecipe peers', () => {
  it('lifts a stylelint and eslint too old for the release', () => {
    const manifest = {
      devDependencies: {
        eslint: '^9.12.0',
        'mikey-pro': '^10.3.4',
        stylelint: '^16.0.0',
      },
    };
    const recipe = buildRecipe([root(manifest)], TO);

    expect(recipe.commands).toStrictEqual([
      ['install', '-D', 'mikey-pro@10.3.21', 'eslint@^10', 'stylelint@^17'],
    ]);
    expect(recipe.specs).toStrictEqual([
      'mikey-pro@10.3.21',
      'eslint@^10',
      'stylelint@^17',
    ]);
  });

  it('lifts a peer in its own section, before the release needs it', () => {
    const manifest = {
      dependencies: { stylelint: '16.2.0' },
      devDependencies: { 'mikey-pro': '^10.3.4' },
    };

    expect(buildRecipe([root(manifest)], TO).commands).toStrictEqual([
      ['install', '--save-prod', 'stylelint@^17'],
      ['install', '-D', 'mikey-pro@10.3.21'],
    ]);
  });

  it.each([
    ['^10.0.0', '^17.0.0'],
    ['10.1.0', '>=17'],
    ['latest', '*'],
    ['workspace:*', 'file:../stylelint'],
  ])('leaves eslint %s and stylelint %s alone', (eslint, stylelint) => {
    const manifest = {
      devDependencies: { eslint, 'mikey-pro': '^10.3.4', stylelint },
    };

    expect(buildRecipe([root(manifest)], TO).specs).toStrictEqual([
      'mikey-pro@10.3.21',
    ]);
  });
});

describe('buildRecipe refusals', () => {
  it.each([
    'workspace:*',
    'file:../mikey-pro',
    'git+https://github.com/chiefmikey/mikey-pro.git',
    'latest',
    '*',
  ])('skips a mikey-pro range of %s instead of guessing', (range) => {
    const manifest = { devDependencies: { 'mikey-pro': range } };

    expect(buildRecipe([root(manifest)], TO)).toStrictEqual({
      skip: `package.json: mikey-pro@${range} is not a version range`,
    });
  });

  it('never prints the credentials in a git URL', () => {
    // Joined here so the secret scan does not take the fixture for a real one.
    const range = ['git+https://user', 'hunter2@example.com/x.git'].join(':');
    const manifest = { devDependencies: { 'mikey-pro': range } };

    expect(buildRecipe([root(manifest)], TO).skip).not.toContain('hunter2');
  });

  it('skips a declaration a plain install would leave behind', () => {
    const manifest = {
      devDependencies: { 'mikey-pro': '^10.3.4' },
      peerDependencies: { 'mikey-pro': '^10' },
    };

    expect(buildRecipe([root(manifest)], TO).skip).toContain(
      'peerDependencies',
    );
  });

  it('skips a lockfile that only gets mikey-pro transitively', () => {
    expect(
      buildRecipe([root({ devDependencies: { lodash: '^4' } })], TO),
    ).toStrictEqual({ skip: 'only transitive' });
  });
});

const found = (version, lockfile, name = 'mikey-pro') => ({
  lockfile,
  name,
  version,
});
const result = (repo, status, versions) => ({
  reference: 'origin/main',
  repo,
  verdict: status && { status },
  versions,
});

describe('outdated', () => {
  it('takes each old lockfile of a behind or defective repo once', () => {
    const report = [
      result('a', 'behind', [
        found('10.3.4', 'package-lock.json'),
        found('10.3.4', 'package-lock.json', '@mikey-pro/eslint-config'),
        found('10.3.21', 'site/package-lock.json'),
        found('10.3.22', 'next/package-lock.json'),
      ]),
      result('b', 'defective', [found('10.3.12', 'package-lock.json')]),
      result('c', 'current', [found('10.3.16', 'package-lock.json')]),
      result('d', null, []),
      { errors: [], ignored: true, repo: 'e', versions: [] },
    ];

    expect(outdated(report, TO)).toStrictEqual([
      { lockfile: 'package-lock.json', reference: 'origin/main', repo: 'a' },
      { lockfile: 'package-lock.json', reference: 'origin/main', repo: 'b' },
    ]);
  });
});

describe('buildPlan', () => {
  it('leaves out a repo with no lockfile it can plan', () => {
    const manifests = [root({ devDependencies: { 'mikey-pro': '^10' } })];
    const { plan, recipes, skipped } = buildPlan(
      [
        { lockfile: 'package-lock.json', manifests, repo: 'group/app' },
        {
          lockfile: 'web/package-lock.json',
          manifests: [root({})],
          repo: 'group/app',
        },
        { error: 'fatal: gone', lockfile: 'package-lock.json', repo: 'lost' },
      ],
      TO,
    );

    expect(plan).toStrictEqual([
      {
        lockfiles: [
          {
            lockfile: 'package-lock.json',
            specs: ['mikey-pro@10.3.21'],
            tier: 'recipe',
          },
        ],
        repo: 'group/app',
      },
    ]);
    expect(Object.keys(recipes)).toStrictEqual(['group/app/package-lock.json']);
    expect(skipped.map(({ reason }) => reason)).toStrictEqual([
      'only transitive',
      'fatal: gone',
    ]);
  });
});

const entry = (repo, lockfile, version = '10.3.4') => ({
  errors: [],
  reference: 'HEAD',
  repo,
  verdict: { status: 'behind' },
  versions: [{ lockfile, name: 'mikey-pro', version }],
});

const monorepo = async (base) => {
  const repo = path.join(base, 'mono');
  const declares = { devDependencies: { 'mikey-pro': '^10.3.4' } };
  // The lockfile sits below the root, so workspace paths are relative to it.
  await writeJson(path.join(repo, 'web/package.json'), declares);
  await writeJson(path.join(repo, 'web/apps/one/package.json'), declares);
  await writeJson(
    path.join(repo, 'web/package-lock.json'),
    lockOf({
      '': {},
      'apps/one': {},
      'apps/one/node_modules/x': locked('1.0.0'),
      'node_modules/mikey-pro': locked('10.3.4'),
    }),
  );
  await writeJson(path.join(repo, 'bare/package.json'), {});
  await writeJson(path.join(repo, 'bare/package-lock.json'), lockOf({}));
  initRepo(repo);
  commitAll(repo);
  // Only what is committed at the reference counts.
  await rm(path.join(repo, 'web/package.json'));
};

describe('pickup-plan CLI', () => {
  let base;
  let report;

  const plan = (...arguments_) =>
    node(
      'pickup-plan.mjs',
      '--report',
      report,
      '--to',
      TO,
      '--out',
      path.join(base, 'out'),
      '--root',
      base,
      ...arguments_,
    );

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), 'pickup-plan-'));
    report = path.join(base, 'report.json');
    await monorepo(base);
  });

  afterAll(async () => {
    await rm(base, { force: true, recursive: true });
  });

  it('writes the plan, the recipes and the goal from git', async () => {
    await writeJson(report, [entry('mono', 'web/package-lock.json')]);
    const { status, stdout } = plan();

    expect(stdout).toBe(
      'PLAN mono: web/package-lock.json\n1 repos planned, 0 skipped\n',
    );
    expect(status).toBe(0);
    const recipes = await readJson(path.join(base, 'out/recipes.json'));

    expect(recipes['mono/web/package-lock.json']).toStrictEqual([
      ['install', '-D', 'mikey-pro@10.3.21'],
      ['install', '-D', 'mikey-pro@10.3.21', '-w', 'apps/one'],
    ]);
    await expect(
      readJson(path.join(base, 'out/goal.json')),
    ).resolves.toStrictEqual({ kind: 'pickup', version: TO });
    await expect(
      readJson(path.join(base, 'out/plan.json')),
    ).resolves.toMatchObject([{ repo: 'mono' }]);
  });

  it('exits 1 when something behind has no plan, and names it', async () => {
    await writeJson(report, [
      entry('mono', 'bare/package-lock.json'),
      entry('nowhere', 'package-lock.json'),
      { ...entry('mono', 'web/package-lock.json'), errors: ['x: broken'] },
    ]);
    const { status, stdout } = plan();

    expect(status).toBe(1);
    expect(stdout).toContain('SKIP mono/bare/package-lock.json: only');
    expect(stdout).toContain('SKIP nowhere/package-lock.json: ');
    expect(stdout).toContain('SKIP mono: unread by the sweep: x: broken');
    expect(stdout).toContain('1 repos planned, 3 skipped');
  });

  it('exits 0 when nothing is behind or all of it is skipped by name', async () => {
    await writeJson(report, [entry('nowhere', 'package-lock.json')]);
    const { status, stdout } = plan('--skip', 'other,nowhere');

    expect(stdout).toBe('0 repos planned, 0 skipped\n');
    expect(status).toBe(0);
  });

  it.each([
    [['--to', '10.3']],
    [['--to', '^10.3.21']],
    [['--nope']],
    [['--report', '/nonexistent/report.json']],
  ])('exits 2 for %s', async (arguments_) => {
    await writeJson(report, []);
    const { status, stderr } = plan(...arguments_);

    expect(status).toBe(2);
    expect(stderr).toContain('pickup-plan:');
  });

  it.each(['-h', '--help'])('only prints the usage for %s', async (flag) => {
    await writeJson(report, [entry('mono', 'web/package-lock.json')]);
    const out = path.join(base, `help${flag}`);
    const { status, stdout } = plan('--out', out, flag);

    expect(status).toBe(0);
    expect(stdout).toContain('usage: pickup-plan.mjs');
    await expect(readJson(path.join(out, 'plan.json'))).rejects.toThrow(
      'ENOENT',
    );
  });

  it('exits 2 for a report that is not a list', async () => {
    await writeJson(report, {});

    expect(plan().status).toBe(2);
  });
});

// A registry in this process: what npm resolves depends on what is published
// when it runs, which tarballs in the repo cannot show.
const registry = async (published) => {
  const server = createServer((request, response) => {
    const name = decodeURIComponent(request.url.slice(1));
    const entries = Object.entries(published[name] ?? {}).map(
      ([version, fields]) => [
        version,
        {
          ...fields,
          dist: { tarball: `http://127.0.0.1/${name}-${version}.tgz` },
          name,
          version,
        },
      ],
    );
    if (entries.length === 0) {
      response.writeHead(404).end('{}');
      return;
    }
    response.end(
      JSON.stringify({
        'dist-tags': { latest: entries.at(-1)[0] },
        name,
        versions: Object.fromEntries(entries),
      }),
    );
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  return server;
};

const release = (stylelint) => ({
  dependencies: { helper: '^1.0.0' },
  peerDependencies: { stylelint },
});

const upgrade = async (directory, manifest) => {
  await runRecipe(directory, buildRecipe([root(manifest)], TO).commands);
  const { packages } = await readJson(
    path.join(directory, 'package-lock.json'),
  );
  return Object.fromEntries(
    Object.entries(packages).map(([key, entry]) => [
      key.replace('node_modules/', ''),
      entry.version,
    ]),
  );
};

describe('a recipe run over what is installed', () => {
  let base;
  let published;
  let server;

  // Installed while helper 1.0.0 was the newest; 1.1.0 is out by upgrade time.
  const installed = async (name, manifest) => {
    published.helper = { '1.0.0': {} };
    const directory = path.join(base, name);
    await writeJson(path.join(directory, 'package.json'), manifest);
    await writeFile(
      path.join(directory, '.npmrc'),
      [
        `registry=http://127.0.0.1:${server.address().port}/`,
        `cache=${path.join(base, 'cache', name)}`,
        'prefer-online=true',
      ].join('\n'),
    );
    await npm(directory, 'install');
    published.helper['1.1.0'] = {};
    return directory;
  };

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), 'pickup-recipe-'));
    published = {
      'mikey-pro': { '10.3.4': release('>=16'), [TO]: release('>=16') },
      stylelint: { '16.0.0': {}, '17.0.0': {} },
    };
    server = await registry(published);
  });

  afterAll(async () => {
    server.close();
    await rm(base, { force: true, recursive: true });
  });

  it('keeps what the lockfile holds beneath mikey-pro', async () => {
    const manifest = { devDependencies: { 'mikey-pro': '10.3.4' } };
    const directory = await installed('plain', manifest);

    await expect(upgrade(directory, manifest)).resolves.toMatchObject({
      helper: '1.0.0',
      'mikey-pro': TO,
    });
  });

  it('removes and installs again only when npm refuses the tree', async () => {
    published['mikey-pro'] = {
      '10.3.4': release('^16.0.0'),
      [TO]: release('^17.0.0'),
    };
    // stylelint in another section installs first, under the old peer range.
    const manifest = {
      dependencies: { stylelint: '^16.0.0' },
      devDependencies: { 'mikey-pro': '10.3.4' },
    };
    const directory = await installed('refused', manifest);

    await expect(upgrade(directory, manifest)).resolves.toMatchObject({
      'mikey-pro': TO,
      stylelint: '17.0.0',
    });
  });
});
