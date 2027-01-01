import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { critical } from '../scripts/audit-fix.mjs';
import {
  attempt,
  cleanManifests,
  describeChange,
  goalFor,
  lintCounts,
  problems,
  reformat,
  rose,
  settled,
  timeLimit,
  unlinted,
} from '../scripts/audit-ship.mjs';

const script = path.resolve(import.meta.dirname, '../scripts/audit-ship.mjs');
const prettier = path.resolve(
  import.meta.dirname,
  '../node_modules/prettier/bin/prettier.cjs',
);
// The shared config reads package.json as `json`, which keeps arrays short.
const PRETTIER_CONFIG = {
  overrides: [{ files: '*.json', options: { parser: 'json' } }],
};
const SHORT = '{\n  "keywords": ["a"],\n  "name": "x"\n}\n';
const eslint = path.resolve(
  import.meta.dirname,
  '../node_modules/eslint/bin/eslint.js',
);
const THROWS = "throw new Error('boom');\n";
const TO = '10.3.21';

const node = (...arguments_) =>
  spawnSync(process.execPath, [script, ...arguments_], { encoding: 'utf8' });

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

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

const writeJson = async (file, data) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(data, null, 2));
};

const writeBin = async (file, lines) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, ['#!/usr/bin/env node', ...lines].join('\n'));
  await chmod(file, 0o755);
};

const lockOf = (packages) => ({ lockfileVersion: 3, packages });
const locked = (version) => ({ version });

const planOf = (...repos) =>
  repos.map((repo) => ({
    lockfiles: [
      {
        lockfile: 'package-lock.json',
        specs: [`mikey-pro@${TO}`],
        tier: 'recipe',
      },
    ],
    repo,
  }));

const pack = async ({ base, repo }, manifest, bin) => {
  const { name, version } = manifest;
  const source = path.join(base, 'source', `${name}-${version}`);
  await writeJson(path.join(source, 'package.json'), manifest);
  if (bin) {
    await writeBin(path.join(source, 'cli.js'), bin);
  }
  await mkdir(path.join(repo, 'vendor'), { recursive: true });
  execFileSync(
    'npm',
    ['pack', '--pack-destination', path.join(repo, 'vendor')],
    { cwd: source, stdio: 'pipe' },
  );
  return `file:vendor/${name}-${version}.tgz`;
};

// eslint that finds one error once mikey-pro has moved, and the real prettier.
const tools = {
  eslint: [
    "const fs = require('node:fs');",
    "const out = process.argv[process.argv.indexOf('--output-file') + 1];",
    "const at = process.cwd() + '/node_modules/mikey-pro/package.json';",
    "const found = require(at).version === '10.3.4' ? [] : ['new-rule'];",
    'const messages = found.map((ruleId) => ({ ruleId, severity: 2 }));',
    'const file = { errorCount: found.length, fatalErrorCount: 0, messages };',
    'fs.writeFileSync(out, JSON.stringify([file]));',
  ],
  prettier: [`require(${JSON.stringify(prettier)});`],
};

// Real installs without a registry: every package is a tarball in the repo.
const project = async (base, name, { bins = {}, files, manifest } = {}) => {
  const repo = path.join(base, name);
  const devDependencies = {};
  for (const version of [TO, '10.3.4']) {
    devDependencies['mikey-pro'] = await pack(
      { base, repo },
      {
        name: 'mikey-pro',
        version,
      },
    );
  }
  for (const [tool, bin] of Object.entries(bins)) {
    devDependencies[tool] = await pack(
      { base, repo },
      { bin: { [tool]: 'cli.js' }, name: tool, version: '1.0.0' },
      bin,
    );
  }
  const file = path.join(repo, 'package.json');
  const full = { devDependencies, name, version: '1.0.0', ...manifest };
  await writeJson(file, full);
  execFileSync(
    'npm',
    ['install', '--package-lock-only', '--no-audit', '--no-fund'],
    { cwd: repo, stdio: 'pipe' },
  );
  await writeJson(path.join(repo, '.prettierrc.json'), PRETTIER_CONFIG);
  for (const [file, content] of Object.entries(files ?? {})) {
    await writeFile(path.join(repo, file), content);
  }
  initRepo(repo);
  commitAll(repo);
  return repo;
};

describe('a slow machine and a second run', () => {
  const passed = { install: 0, scripts: {} };

  it('stretches a time limit with the load, up to eight times', () => {
    expect(timeLimit(15, 4, 16)).toBe(15 * 60_000);
    expect(timeLimit(15, 48, 16)).toBe(45 * 60_000);
    expect(timeLimit(15, 900, 16)).toBe(120 * 60_000);
  });

  it('marks a command it stopped for time', async () => {
    const stopped = await attempt(os.tmpdir(), ['sleep', '20'], 0.001);
    const failed = await attempt(os.tmpdir(), ['false']);

    expect([stopped.code, stopped.timedOut]).toStrictEqual([124, true]);
    expect([failed.code, failed.timedOut]).toStrictEqual([1, false]);
  });

  it('holds a change when either measure ran out of time', () => {
    const slow = { ...passed, timedOut: true };

    expect(problems(slow, passed)).toStrictEqual([
      'a check ran out of time; run again',
    ]);
    expect(problems(passed, slow)).toStrictEqual([
      'a check ran out of time; run again',
    ]);
  });

  it.each([
    ['verify', { held: ['test now fails'] }, true],
    ['verify', { held: [], timedOut: true }, false],
    ['open', { queued: true }, true],
    ['open', { mergeCommand: 'gitea-api --repo a/b', queued: false }, true],
    ['open', { note: 'cicd ready ran out of time', queued: false }, false],
  ])('knows whether a saved %s result %o is final', (phase, saved, final) => {
    expect(settled(phase, saved)).toBe(final);
  });
});

describe('a bump that was never linted', () => {
  const ran = { code: 1, errors: 3, fatal: 0, rules: {} };
  const failed = { code: 2, error: 'Error: boom\nat x', errors: null };
  const bump = ['install -D mikey-pro@10.3.28'];

  it.each([
    [ran, bump, undefined],
    [failed, bump, 'lint did not run: Error: boom'],
    [null, bump, 'lint did not run: no eslint to run'],
    [
      null,
      ['install -D @mikey-pro/eslint-config-react@10.3.28'],
      'lint did not run: no eslint to run',
    ],
    [null, ['install -D @mikey-pro/prettier-config@10.3.28'], undefined],
  ])('reads lint %o after %o as %s', (lint, specs, why) => {
    expect(unlinted({ lint }, specs)).toBe(why);
  });
});

describe('audit-ship goals', () => {
  let directory;

  const findings = async (packages) => {
    await writeJson(
      path.join(directory, 'package-lock.json'),
      lockOf(packages),
    );
    return goalFor({ kind: 'pickup', version: TO }).findings(directory);
  };

  beforeAll(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'ship-goal-'));
  });

  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('leaves the security job as it was', () => {
    const goal = goalFor();
    const locks = [
      { lockfile: 'package-lock.json', specs: ['a@^2', 'b@^3'] },
      { lockfile: 'web/package-lock.json' },
    ];

    expect(goal.branch).toBe('fix/audit-critical-advisories');
    expect(goal.title).toBe('fix(deps): clear critical npm advisories');
    expect(goal.findings).toBe(critical);
    expect(goal.left([{}, {}])).toBe('2 critical left');
    expect(describeChange(locks, goal)).toBe(
      [
        'Clears every critical npm advisory on the default branch.',
        '',
        '- package-lock.json: a@^2 b@^3',
        '- web/package-lock.json: in-range lockfile refresh',
      ].join('\n'),
    );
  });

  it('names the branch, title and summary after the pickup version', () => {
    const goal = goalFor({ kind: 'pickup', version: TO });

    expect(goal.branch).toBe('chore/mikey-pro-10.3.21');
    expect(goal.title).toBe('chore(deps): move mikey-pro to 10.3.21');
    expect(describeChange([], goal)).toBe(
      'Moves the shared lint and format config to 10.3.21.\n',
    );
  });

  it('finds the packages still locked below the version', async () => {
    const left = await findings({
      'node_modules/a/node_modules/@mikey-pro/eslint-config': locked('10.3.4'),
      'node_modules/mikey-pro': locked(TO),
    });

    expect(left).toStrictEqual([
      '@mikey-pro/eslint-config@10.3.4 is still below 10.3.21',
    ]);
    expect(goalFor({ kind: 'pickup', version: TO }).left(left)).toBe(left[0]);
  });

  it('finds nothing at or above the version', async () => {
    await expect(
      findings({
        'node_modules/@mikey-pro/prettier-config': locked('10.4.0'),
        'node_modules/mikey-pro': locked(TO),
      }),
    ).resolves.toStrictEqual([]);
  });

  it('fails a lockfile that lost mikey-pro altogether', async () => {
    await expect(
      findings({ 'node_modules/lodash': locked('4.0.0') }),
    ).resolves.toStrictEqual(['no mikey-pro package is locked']);
  });

  it.each([
    [{ kind: 'refactor' }, 'unknown goal kind: refactor'],
    [{}, 'unknown goal kind'],
    [null, 'unknown goal kind'],
    [{ kind: 'pickup' }, 'not X.Y.Z'],
    [{ kind: 'pickup', version: '10.3' }, 'not X.Y.Z'],
  ])('refuses the goal %j', (data, message) => {
    expect(() => goalFor(data)).toThrow(message);
  });
});

describe('audit-ship with a pickup plan', () => {
  let base;
  let out;

  const ship = (...arguments_) =>
    node(...arguments_, '--plan', out, '--root', base);

  const move = [
    ['uninstall', 'mikey-pro'],
    ['install', '-D', `./vendor/mikey-pro-${TO}.tgz`],
  ];
  const onBranch = (name, file) =>
    git(path.join(base, name), 'show', `chore/mikey-pro-${TO}:${file}`);

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), 'ship-pickup-'));
    out = path.join(base, 'out');
    await writeJson(path.join(out, 'goal.json'), {
      kind: 'pickup',
      version: TO,
    });
  });

  afterAll(async () => {
    await rm(base, { force: true, recursive: true });
  });

  it('refuses --urgent before anything runs', async () => {
    await writeJson(path.join(out, 'plan.json'), planOf('app'));
    const { status, stderr } = ship('verify', '--urgent', 'app');

    expect(status).not.toBe(0);
    expect(stderr).toContain('--urgent marks security work');
    expect(existsSync(path.join(out, 'results'))).toBe(false);
  });

  it('refuses a goal of an unknown kind', async () => {
    const other = path.join(base, 'unknown');
    await writeJson(path.join(other, 'goal.json'), { kind: 'refactor' });
    const { status, stderr } = node('status', '--plan', other);

    expect(status).not.toBe(0);
    expect(stderr).toContain('unknown goal kind: refactor');
  });

  it('holds a lockfile with no recipe rather than climb the ladder', async () => {
    await writeJson(path.join(out, 'plan.json'), planOf('unplanned'));
    const { stdout } = ship('verify');

    expect(stdout).toContain(
      'HELD unplanned the plan does not clear every lockfile',
    );
  });

  it('commits what reaches the version and holds what lost the package', async () => {
    await project(base, 'app');
    await project(base, 'lost');
    await writeJson(path.join(out, 'plan.json'), planOf('app', 'lost'));
    await writeJson(path.join(out, 'recipes.json'), {
      'app/package-lock.json': move,
      'lost/package-lock.json': [['uninstall', 'mikey-pro']],
    });

    const { stdout } = ship('verify');

    expect(stdout).toContain('ok   app');
    expect(stdout).toContain(
      'HELD lost package-lock.json: no mikey-pro package is locked',
    );
    expect(
      git(
        path.join(base, 'app'),
        'log',
        '-1',
        '--format=%s',
        'chore/mikey-pro-10.3.21',
      ),
    ).toBe('chore(deps): move mikey-pro to 10.3.21\n');
  }, 300_000);

  it('keeps a clean manifest clean and names the rules that rose', async () => {
    const manifest = { keywords: ['a'] };
    const tidy = await project(base, 'tidy', { bins: tools, manifest });
    execFileSync(process.execPath, [prettier, '--write', 'package.json'], {
      cwd: tidy,
      stdio: 'pipe',
    });
    commitAll(tidy);
    // As npm writes it, which this config does not accept.
    await project(base, 'messy', { bins: tools, manifest });
    await writeJson(path.join(out, 'plan.json'), planOf('tidy', 'messy'));
    await writeJson(path.join(out, 'recipes.json'), {
      'messy/package-lock.json': move,
      'tidy/package-lock.json': move,
    });

    const { stdout } = ship('verify', '--jobs', '1');

    expect(stdout).toContain('ok   tidy rose: new-rule 0->1\n');
    expect(stdout).toContain('ok   messy rose: new-rule 0->1\n');
    expect(onBranch('tidy', 'package.json')).toContain('"keywords": ["a"]');
    expect(onBranch('messy', 'package.json')).toContain('"keywords": [\n');
    await expect(
      readJson(path.join(out, 'results/verify-tidy.json')),
    ).resolves.toMatchObject({ locks: [{ rose: { 'new-rule': [0, 1] } }] });
  }, 300_000);

  it('reports a repo where eslint never ran as unverified, never ok', async () => {
    const broken = await project(base, 'broken', {
      bins: { eslint: [`require(${JSON.stringify(eslint)});`] },
      files: { 'eslint.config.js': THROWS },
    });
    await writeJson(path.join(out, 'plan.json'), planOf('broken'));
    await writeJson(path.join(out, 'recipes.json'), {
      'broken/package-lock.json': move,
    });

    const { stdout } = ship('verify');

    expect(stdout).toBe(
      'UNVERIFIED broken package-lock.json: lint did not run: Error: boom\n',
    );
    expect(
      git(broken, 'log', '-1', '--format=%s', `chore/mikey-pro-${TO}`),
    ).toBe('init\n');
    expect(ship('open').stdout).toBe('');
  }, 300_000);

  it('runs the checks of a repo with no CI and holds what now fails', async () => {
    const check =
      "process.exit(require('mikey-pro/package.json').version === '10.3.4' ? 0 : 1)";
    await project(base, 'checked', {
      manifest: { scripts: { test: `node -e "${check}"` } },
    });
    await writeJson(path.join(out, 'plan.json'), planOf('checked'));
    await writeJson(path.join(out, 'recipes.json'), {
      'checked/package-lock.json': move,
    });

    const { stdout } = ship('verify');

    expect(stdout).toContain(
      'HELD checked package-lock.json: test now fails\n',
    );
  }, 300_000);

  it('measures the bump in a tree without what the first build left', async () => {
    // Fails only on output an earlier run left behind, as a compiled copy of
    // eslint.config.js under lib/ does to lint.
    const check =
      "const fs = require('fs'); if (fs.existsSync('built')) process.exit(1); fs.writeFileSync('built', '')";
    await project(base, 'rebuilt', {
      manifest: { scripts: { build: `node -e "${check}"` } },
    });
    await writeJson(path.join(out, 'plan.json'), planOf('rebuilt'));
    await writeJson(path.join(out, 'recipes.json'), {
      'rebuilt/package-lock.json': move,
    });

    const { stdout } = ship('verify');

    expect(stdout).toBe('ok   rebuilt\n');
  }, 300_000);

  it('fast-forwards a repo with no remote, which needs no pull request', async () => {
    await writeJson(path.join(out, 'plan.json'), planOf('app'));

    const { stdout } = ship('open');

    expect(stdout).toBe('ok   app\n');
    expect(git(path.join(base, 'app'), 'log', '-1', '--format=%s')).toBe(
      'chore(deps): move mikey-pro to 10.3.21\n',
    );

    const state = ship('status');

    expect(state.stdout).toBe('0 of 0 merged\n');
    expect(state.status).toBe(1);
  }, 300_000);
});

describe('a base that moved after verify', () => {
  const originalPath = process.env.PATH;
  const branch = `chore/mikey-pro-${TO}`;
  let base;
  let out;
  let repo;
  let log;

  const ship = (phase) => node(phase, '--plan', out, '--root', base).stdout;
  const result = (step) => readJson(path.join(out, `results/${step}-app.json`));
  const origin = (...arguments_) =>
    git(path.join(base, 'origin.git'), ...arguments_).trim();
  const calls = async () => (existsSync(log) ? readFile(log, 'utf8') : '');
  const held =
    "HELD app the base's package files moved since verify: package-lock.json, package.json; run verify again\n";

  // Another commit on the base, made through a second clone when pushed.
  const moveBase = async (files, { remote = true } = {}) => {
    const other = remote ? path.join(base, 'other') : repo;
    if (remote) {
      git(base, 'clone', '-q', path.join(base, 'origin.git'), other);
      git(other, 'config', 'user.name', 't');
      git(other, 'config', 'user.email', 't@example.com');
    }
    for (const name of files) {
      const file = path.join(other, name);
      if (name.endsWith('.json')) {
        const text = await readFile(file, 'utf8');
        await writeFile(
          file,
          text.replaceAll('"version": "1.0.0"', '"version": "1.0.1"'),
        );
      } else {
        await writeFile(file, 'moved\n');
      }
    }
    commitAll(other);
    if (remote) {
      git(other, 'push', '-q', 'origin', 'main');
    }
  };

  const setUp = async ({ remote = true } = {}) => {
    repo = await project(base, 'app');
    if (remote) {
      git(base, 'init', '-q', '--bare', '-b', 'main', 'origin.git');
      // Absolute: audit-ship pushes from a worktree somewhere else.
      git(repo, 'remote', 'add', 'origin', path.join(base, 'origin.git'));
      git(repo, 'push', '-q', 'origin', 'main');
    }
    await writeJson(path.join(out, 'goal.json'), {
      kind: 'pickup',
      version: TO,
    });
    await writeJson(path.join(out, 'plan.json'), planOf('app'));
    await writeJson(path.join(out, 'recipes.json'), {
      'app/package-lock.json': [
        ['uninstall', 'mikey-pro'],
        ['install', '-D', `./vendor/mikey-pro-${TO}.tgz`],
      ],
    });
    expect(ship('verify')).toBe('ok   app\n');
  };

  // The redone branch: the new base's package files plus the recipe.
  const expectRedone = (cwd) => {
    const manifest = JSON.parse(git(cwd, 'show', `${branch}:package.json`));

    expect(manifest.version).toBe('1.0.1');
    expect(manifest.devDependencies['mikey-pro']).toContain(TO);
    git(cwd, 'merge-base', '--is-ancestor', 'main', branch);
  };

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), 'ship-stale-'));
    out = path.join(base, 'out');
    log = path.join(base, 'calls');
    // cicd cannot queue a repo with no CI, so it names the merge command.
    const stubs = {
      cicd: "echo 'gitea-api --repo a/b merge-pr 7'; exit 2",
      'gitea-api': `echo "$*" >> "${log}"; echo '"number": 7'`,
    };
    for (const [name, body] of Object.entries(stubs)) {
      const file = path.join(base, 'bin', name);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, `#!/bin/sh\n${body}\n`);
      await chmod(file, 0o755);
    }
    process.env.PATH = `${path.join(base, 'bin')}:${originalPath}`;
  });

  afterEach(async () => {
    process.env.PATH = originalPath;
    await rm(base, { force: true, recursive: true });
  });

  it('pushes nothing, and verifies again from the new base', async () => {
    await setUp();
    await moveBase(['package.json', 'package-lock.json']);

    expect(ship('open')).toBe(held);
    expect(origin('branch', '--list', branch)).toBe('');
    await expect(calls()).resolves.toBe('');
    expect(settled('open', await result('open'))).toBe(false);
    expect(settled('verify', await result('verify'))).toBe(false);

    expect(ship('verify')).toBe('ok   app\n');
    git(repo, 'merge', '-q', '--ff-only', 'origin/main');
    expectRedone(repo);
    ship('open');

    expect(origin('rev-parse', branch)).toBe(
      git(repo, 'rev-parse', branch).trim(),
    );
  }, 300_000);

  it('opens as usual when only other files moved', async () => {
    await setUp();
    await moveBase(['notes.txt']);

    expect(ship('open')).toBe('HELD app PR 7 waits for the merge phase\n');
    expect(origin('branch', '--list', branch)).toContain(branch);
  }, 300_000);

  it('merges nothing, and redoes a pushed branch without forcing', async () => {
    await setUp();
    ship('open');
    const pushed = origin('rev-parse', branch);
    await moveBase(['package.json', 'package-lock.json']);

    expect(ship('merge')).toBe(held);
    await expect(calls()).resolves.not.toContain('merge-pr');
    expect(settled('merge', await result('merge'))).toBe(false);
    expect(settled('open', await result('open'))).toBe(false);

    expect(ship('verify')).toBe('ok   app\n');
    ship('open');
    git(repo, 'merge', '-q', '--ff-only', 'origin/main');
    expectRedone(path.join(base, 'origin.git'));
    // Throws unless the old push is still part of the branch.
    origin('merge-base', '--is-ancestor', pushed, branch);

    expect(ship('merge')).toBe('ok   app\n');
    await expect(calls()).resolves.toContain('merge-pr 7');
  }, 300_000);

  it('holds a repo with no remote the same way', async () => {
    await setUp({ remote: false });
    await moveBase(['package.json', 'package-lock.json'], { remote: false });

    expect(ship('open')).toBe(held);
    expect(ship('verify')).toBe('ok   app\n');
    expectRedone(repo);
    expect(ship('open')).toBe('ok   app\n');
  }, 300_000);
});

describe('lint across folders', () => {
  let directory;

  const file = async (name, content = 'export default [];\n') => {
    await mkdir(path.dirname(path.join(directory, name)), { recursive: true });
    await writeFile(path.join(directory, name), content);
  };

  // One error, under a rule named by `rule`; `api` alone exits 1.
  const eslintNaming = (folder, rule) =>
    writeBin(path.join(directory, folder, 'node_modules/.bin/eslint'), [
      "const fs = require('node:fs');",
      "const { basename } = require('node:path');",
      "const out = process.argv[process.argv.indexOf('--output-file') + 1];",
      `const messages = [{ ruleId: ${rule}, severity: 2 }];`,
      'const one = { errorCount: 1, fatalErrorCount: 0, messages };',
      'fs.writeFileSync(out, JSON.stringify([one]));',
      "process.exit(basename(process.cwd()) === 'api' ? 1 : 0);",
    ]);

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'ship-folders-'));
    initRepo(directory);
  });

  afterEach(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('sums the folders with a config, but not under another lockfile', async () => {
    await file('services/api/eslint.config.mjs');
    await file('services/web/eslint.config.mjs');
    await file('other/package-lock.json', '{}\n');
    await file('other/eslint.config.js');
    await file('other/deep/eslint.config.cjs');
    git(directory, 'add', 'services', 'other');
    await eslintNaming('.', 'basename(process.cwd())');
    await eslintNaming('services/web', "'own'");

    await expect(lintCounts(directory)).resolves.toStrictEqual({
      code: 1,
      errors: 2,
      fatal: 0,
      rules: { api: 1, own: 1 },
    });
  });

  it('has no counts when one folder writes no report', async () => {
    await file('services/api/eslint.config.mjs');
    await file('services/web/eslint.config.mjs');
    git(directory, 'add', 'services');
    await eslintNaming('.', "'root'");
    await writeBin(
      path.join(directory, 'services/web/node_modules/.bin/eslint'),
      ["console.error('no such plugin');", 'process.exit(2);'],
    );

    await expect(lintCounts(directory)).resolves.toStrictEqual({
      code: 2,
      error: 'no such plugin',
      errors: null,
      fatal: null,
    });
  });

  it('gives the reason when a config throws', async () => {
    await file('eslint.config.js', THROWS);
    await mkdir(path.join(directory, 'node_modules/.bin'), { recursive: true });
    await symlink(eslint, path.join(directory, 'node_modules/.bin/eslint'));

    await expect(lintCounts(directory)).resolves.toStrictEqual({
      code: 2,
      error: 'Error: boom',
      errors: null,
      fatal: null,
    });
  });
});

describe('what a lint measure counts', () => {
  let directory;

  const file = async (name, content) => {
    await mkdir(path.dirname(path.join(directory, name)), { recursive: true });
    await writeFile(path.join(directory, name), content);
  };

  beforeEach(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'ship-counts-'));
    initRepo(directory);
    await file(
      'eslint.config.mjs',
      "export default [{ rules: { 'no-var': 'error' } }];\n",
    );
    await file('.gitignore', 'dist/\nnode_modules/\n');
    await file('index.js', 'var a = 1;\n');
    commitAll(directory);
    await mkdir(path.join(directory, 'node_modules/.bin'), { recursive: true });
    await symlink(eslint, path.join(directory, 'node_modules/.bin/eslint'));
  });

  afterEach(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  // A repo with no CI builds during the first measure, so the second one would
  // otherwise count the built output as new errors.
  it('leaves out built output and anything else git does not track', async () => {
    await file('dist/bundle.js', 'var b = 1;\n');
    await file('generated.js', 'var c = 1;\n');

    await expect(lintCounts(directory)).resolves.toStrictEqual({
      code: 1,
      errors: 1,
      fatal: 0,
      rules: { 'no-var': 1 },
    });
  });

  // eslint's own `json` report embeds every linted file's source
  it('asks for a report without file sources', async () => {
    const binary = path.join(directory, 'node_modules/.bin/eslint');
    const kept = path.join(directory, 'node_modules/report.json');
    await rm(binary);
    await writeBin(binary, [
      "const { spawnSync } = require('node:child_process');",
      "const fs = require('node:fs');",
      'const args = process.argv.slice(2);',
      `spawnSync(process.execPath, [${JSON.stringify(eslint)}, ...args]);`,
      "const out = args[args.indexOf('--output-file') + 1];",
      `fs.copyFileSync(out, ${JSON.stringify(kept)});`,
    ]);
    await lintCounts(directory);
    const report = await readJson(kept);

    expect(report).toHaveLength(2);
    expect(report.every((entry) => !('source' in entry))).toBe(true);
  });
});

describe('lint by rule', () => {
  let directory;

  const eslintReporting = (report) =>
    writeBin(path.join(directory, 'node_modules/.bin/eslint'), [
      "const fs = require('node:fs');",
      "const out = process.argv[process.argv.indexOf('--output-file') + 1];",
      report ? `fs.writeFileSync(out, '${JSON.stringify(report)}');` : '',
    ]);

  beforeAll(async () => {
    directory = await mkdtemp(path.join(os.tmpdir(), 'ship-lint-'));
  });

  afterAll(async () => {
    await rm(directory, { force: true, recursive: true });
  });

  it('counts errors per rule, parse errors apart, warnings not at all', async () => {
    await eslintReporting([
      {
        errorCount: 3,
        fatalErrorCount: 1,
        messages: [
          { ruleId: 'a', severity: 2 },
          { ruleId: 'a', severity: 2 },
          { ruleId: 'b', severity: 1 },
          { fatal: true, ruleId: null, severity: 2 },
        ],
      },
    ]);

    await expect(lintCounts(directory)).resolves.toMatchObject({
      errors: 3,
      fatal: 1,
      rules: { a: 2, 'parse error': 1 },
    });
  });

  it('lists what went up, and nothing when a run wrote no report', async () => {
    const before = { rules: { a: 2, b: 5, c: 1 } };
    const after = { rules: { a: 4, b: 1, c: 1, d: 1 } };

    expect(rose(before, after)).toStrictEqual({ a: [2, 4], d: [0, 1] });
    await eslintReporting();
    const none = await lintCounts(directory);

    expect(rose(before, none)).toBeUndefined();
    expect(rose(null, after)).toBeUndefined();
  });
});

const read = (file) => readFile(file, 'utf8');
const asNpm = (file) => writeJson(file, { keywords: ['a'], name: 'x' });

describe('manifest formatting', () => {
  let repo;
  const web = () => path.join(repo, 'web');
  const nested = () => path.join(web(), 'apps/one/package.json');

  beforeEach(async () => {
    repo = await mkdtemp(path.join(os.tmpdir(), 'ship-format-'));
    await mkdir(path.dirname(nested()), { recursive: true });
    await mkdir(path.join(web(), 'node_modules/.bin'), { recursive: true });
    await symlink(prettier, path.join(web(), 'node_modules/.bin/prettier'));
    await writeJson(path.join(repo, '.prettierrc.json'), PRETTIER_CONFIG);
    await writeFile(path.join(web(), 'package.json'), SHORT);
    await writeFile(nested(), SHORT);
    await writeJson(path.join(web(), 'package-lock.json'), {
      packages: { '': {}, 'apps/one': {}, 'node_modules/one': { link: true } },
    });
    initRepo(repo);
    git(repo, 'add', '.prettierrc.json', 'web/package.json', 'web/apps');
    git(repo, 'commit', '-qm', 'init');
  });

  afterEach(async () => {
    await rm(repo, { force: true, recursive: true });
  });

  it('formats a clean manifest npm rewrote, workspaces too', async () => {
    const clean = await cleanManifests(web());
    await asNpm(nested());
    await reformat(web(), clean);

    expect(clean.size).toBe(2);
    await expect(read(nested())).resolves.toBe(SHORT);
  });

  it('checks only the manifests npm writes', async () => {
    const stored = path.join(web(), 'packages/left-pad/1.0.0/package.json');
    await mkdir(path.dirname(stored), { recursive: true });
    await writeFile(stored, SHORT);
    git(repo, 'add', 'web/packages');
    const clean = await cleanManifests(web());

    expect([...clean.keys()]).toStrictEqual([
      path.join(web(), 'package.json'),
      nested(),
    ]);
  });

  it('leaves a manifest that was not clean as npm wrote it', async () => {
    await asNpm(nested());
    const written = await read(nested());
    const clean = await cleanManifests(web());
    await writeJson(nested(), { keywords: ['b'], name: 'x' });
    await reformat(web(), clean);

    expect([...clean.keys()]).toStrictEqual([path.join(web(), 'package.json')]);
    await expect(read(nested())).resolves.not.toBe(written);
    await expect(read(nested())).resolves.toContain('"keywords": [\n');
  });

  it('leaves it when prettier fails or is gone', async () => {
    const clean = await cleanManifests(web());
    await asNpm(nested());
    const written = await read(nested());
    const binary = path.join(web(), 'node_modules/.bin/prettier');
    await rm(binary);
    await reformat(web(), clean);

    await expect(read(nested())).resolves.toBe(written);
    await writeBin(binary, ['process.exit(2);']);
    await reformat(web(), clean);

    await expect(read(nested())).resolves.toBe(written);
    await expect(cleanManifests(web())).resolves.toStrictEqual(new Map());
    await rm(binary);
    await expect(cleanManifests(web())).resolves.toStrictEqual(new Map());
  });
});
