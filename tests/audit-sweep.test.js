import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { upgradeSpecs } from '../scripts/audit-fix.mjs';
import { problems } from '../scripts/audit-ship.mjs';
import {
  auditFailure,
  exitCode,
  format,
  summarizeAudit,
  sweep,
} from '../scripts/audit-sweep.mjs';

const advisory = (severity) => ({ severity, url: `https://ghsa/${severity}` });

// A workspace whose linter is nested under another package, where npm's own
// `effects` edges stop before reaching anything the project declares.
const lock = {
  packages: {
    '': { workspaces: ['api'] },
    api: { devDependencies: { '@scope/config': '^1' }, name: 'api' },
    'node_modules/@scope/config': { dependencies: { linter: '^1' } },
    'node_modules/@scope/config/node_modules/linter': {
      dependencies: { templates: '1.0.0' },
    },
    'node_modules/templates': { version: '1.0.0' },
  },
};

const report = {
  vulnerabilities: {
    linter: {
      effects: [],
      isDirect: false,
      name: 'linter',
      nodes: ['node_modules/@scope/config/node_modules/linter'],
      severity: 'critical',
      via: ['templates'],
    },
    templates: {
      effects: ['linter'],
      isDirect: false,
      name: 'templates',
      nodes: ['node_modules/templates'],
      severity: 'critical',
      via: [advisory('critical'), advisory('high')],
    },
  },
};

const run = (cwd, ...arguments_) =>
  execFileSync(
    'git',
    ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...arguments_],
    { cwd, stdio: 'pipe' },
  );

describe('summarizeAudit', () => {
  it('reports the source advisory and the declared dependency behind it', () => {
    expect(summarizeAudit(report, lock)).toStrictEqual([
      expect.objectContaining({
        direct: ['@scope/config'],
        name: 'templates',
        urls: ['https://ghsa/critical'],
        versions: ['1.0.0'],
      }),
    ]);
  });

  it('treats a missing report as a failure, never as clean', () => {
    expect(() =>
      summarizeAudit({ error: { summary: 'registry down' } }, lock),
    ).toThrow('registry down');
  });
});

describe('auditFailure', () => {
  it('names why npm gave no report', () => {
    const stderr = 'npm warn old lockfile\nnpm error code ECONNRESET\n';

    expect(auditFailure({ stderr })).toBe(
      'npm audit failed: npm error code ECONNRESET',
    );
    expect(auditFailure({ killed: true, stderr })).toBe('npm audit timed out');
    expect(auditFailure({})).toBe('npm audit failed: no output');
  });
});

describe('upgradeSpecs', () => {
  const manifest = {
    devDependencies: {
      '@mikey-pro/eslint-config': '^10.1.0',
      '@mikey-pro/prettier-config': '^10.1.0',
      '@vitest/coverage-v8': '^2.0.0',
      stylelint: '^16.1.0',
      vitest: '^2.0.0',
    },
  };

  it('moves version families together and lifts an old stylelint', () => {
    const specs = upgradeSpecs(
      manifest,
      ['@mikey-pro/eslint-config', 'vitest'],
      {
        fixes: [true, { name: 'vitest', version: '5.1.2' }],
        latest: () => '10.3.20',
      },
    );

    expect(specs.toSorted()).toStrictEqual([
      '@mikey-pro/eslint-config@^10.3.20',
      '@mikey-pro/prettier-config@^10.3.20',
      '@vitest/coverage-v8@^5.1.2',
      'stylelint@^17',
      'vitest@^5.1.2',
    ]);
  });

  it('never lowers a dependency to clear an advisory', () => {
    const beta = { dependencies: { 'next-auth': '^5.0.0-beta.31' } };
    const fixes = [{ name: 'next-auth', version: '4.24.15' }];

    expect(
      upgradeSpecs(beta, ['next-auth'], {
        fixes,
        latest: () => '4.24.15',
      }),
    ).toStrictEqual([]);
    expect(
      upgradeSpecs(beta, ['next-auth'], {
        fixes,
        latest: () => '5.1.0',
      }),
    ).toStrictEqual(['next-auth@^5.1.0']);
  });
});

describe('problems', () => {
  const after = { install: 0, scripts: { build: 2 } };

  it('holds a failing check when the old install was too broken to run it', () => {
    expect(problems({ install: 1, scripts: {} }, after)).toStrictEqual([
      'build fails and the old install could not show it did before',
    ]);
  });

  it('lets through a check that already failed before', () => {
    expect(
      problems({ install: 0, scripts: { build: 2 } }, after),
    ).toStrictEqual([]);
  });
});

describe('sweep', () => {
  let root;

  const sweepWithReport = () => sweep({ audit: async () => report, root });

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'audit-sweep-test-'));
    const repo = path.join(root, 'app');
    await mkdir(repo);
    run(repo, 'init', '-q', '-b', 'main');
    await writeFile(path.join(repo, 'package-lock.json'), JSON.stringify(lock));
    run(repo, 'add', '.');
    run(
      repo,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@t',
      'commit',
      '-qm',
      'init',
    );
    // What is on the branch counts, not what is in the working tree.
    await rm(path.join(repo, 'package-lock.json'));
    run(repo, 'config', 'core.fsmonitor', `touch ${root}/ran`);
    await mkdir(path.join(root, 'empty'));
    run(path.join(root, 'empty'), 'init', '-q');
  });

  afterAll(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it('audits the committed lockfile without running repo config', async () => {
    const results = await sweepWithReport();

    expect(results.map((result) => result.repo)).toStrictEqual(['app']);
    expect(results[0].lockfiles[0].findings).toHaveLength(1);
    expect(exitCode(results)).toBe(1);
    expect(existsSync(`${root}/ran`)).toBe(false);
  });

  it('reads another remote when origin is gone, and says so when none answer', async () => {
    const repo = path.join(root, 'app');
    run(repo, 'remote', 'add', 'origin', path.join(root, 'gone'));
    const stale = await sweepWithReport();

    expect(stale[0].stale).toBe(true);

    run(repo, 'clone', '-q', '--bare', '.', path.join(root, 'mirror.git'));
    run(repo, 'remote', 'add', 'backup', path.join(root, 'mirror.git'));
    const results = await sweepWithReport();

    expect(results[0].reference).toMatch(/^backup\/(?:HEAD|main)$/u);
    expect(results[0].stale).toBeUndefined();
  });

  it('exits 2 when a lockfile could not be audited', async () => {
    const results = await sweep({
      audit: async () => {
        throw new Error('offline');
      },
      root,
    });

    expect(results[0].lockfiles[0].error).toBe('offline');
    expect(exitCode(results)).toBe(2);
  });
});

describe('format', () => {
  it('lists what was not audited and counts only what was', () => {
    const finding = { direct: ['b'], name: 'a', versions: ['1.0.0'] };
    const lockfiles = [
      { findings: [finding], lockfile: 'package-lock.json' },
      { error: 'no manifest', lockfile: 'web/package-lock.json' },
    ];

    expect(format([{ lockfiles, repo: 'app', stale: true }])).toBe(
      [
        'STALE app: no remote answered, read a local copy',
        'app/package-lock.json: a@1.0.0 via b',
        'UNAUDITED app/web/package-lock.json: no manifest',
        '1 lockfiles audited in 1 repos',
      ].join('\n'),
    );
  });
});
