import { execFileSync } from 'node:child_process';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { mergeRepo, openGithubPull } from '../scripts/audit-merge.mjs';

const BRANCH = 'chore/mikey-pro-1.0.0';

const git = (cwd, ...arguments_) =>
  execFileSync('git', ['-C', cwd, ...arguments_], { stdio: 'pipe' }).toString();

const commit = async (cwd, file) => {
  await writeFile(path.join(cwd, file), `${file}\n`);
  git(cwd, 'add', '--', file);
  const who = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
  const quiet = ['-c', 'core.hooksPath=/x', '-c', 'maintenance.auto=false'];
  git(cwd, ...who, ...quiet, '-c', 'gc.auto=0', 'commit', '-qm', file);
};

const merge = (directory, { ci = false, github = false } = {}) =>
  mergeRepo({
    branch: BRANCH,
    opened: { github, name: 'a/b', pr: '7', repo: 'b' },
    tree: directory,
    verified: { base: 'main', ci },
  });

describe('audit-merge', () => {
  let base;
  let log;
  const originalPath = process.env.PATH;

  // Stands in for gitea-api and gh: records each call; `checks` answers as told.
  const stub = async (name, checks = 'exit 0') => {
    const file = path.join(base, 'bin', name);
    await writeFile(
      file,
      `#!/bin/sh\necho "${name} $*" >> "${log}"\nif [ "$2" = checks ]; then ${checks}; fi\nif [ "$2" = create ]; then echo https://github.com/a/b/pull/7; fi\n`,
    );
    await chmod(file, 0o755);
  };

  // A clone on the bump branch, pushed, with `files` changed.
  const tree = async (name, files, { push = true } = {}) => {
    const origin = path.join(base, `${name}.git`);
    const directory = path.join(base, name);
    execFileSync('git', ['init', '--quiet', '--bare', '-b', 'main', origin]);
    execFileSync('git', ['clone', '--quiet', origin, directory], {
      stdio: 'pipe',
    });
    git(directory, 'switch', '--quiet', '-c', 'main');
    await commit(directory, 'README.md');
    git(directory, 'push', '--quiet', 'origin', 'main');
    git(directory, 'switch', '--quiet', '-c', BRANCH);
    for (const file of files) {
      await commit(directory, file);
    }
    if (push) {
      git(directory, 'push', '--quiet', 'origin', BRANCH);
    }
    return directory;
  };

  const calls = async () => {
    try {
      return await readFile(log, 'utf8');
    } catch {
      return '';
    }
  };

  beforeEach(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), 'ship-merge-'));
    log = path.join(base, 'calls');
    await mkdir(path.join(base, 'bin'));
    await stub('gitea-api');
    await stub('gh');
    process.env.PATH = `${path.join(base, 'bin')}:${originalPath}`;
  });

  afterEach(async () => {
    process.env.PATH = originalPath;
    await rm(base, { force: true, recursive: true });
  });

  it('merges a pushed branch that changes only package files', async () => {
    const directory = await tree('ok', ['package.json', 'package-lock.json']);

    await expect(merge(directory)).resolves.toMatchObject({ queued: true });
    await expect(calls()).resolves.toBe('gitea-api --repo a/b merge-pr 7\n');
  });

  it('holds a branch that changes anything else', async () => {
    const directory = await tree('extra', ['package.json', 'index.js']);

    await expect(merge(directory)).resolves.toMatchObject({
      held: ['changes more than package files: index.js'],
    });
    await expect(calls()).resolves.toBe('');
  });

  it('holds a commit that was never pushed', async () => {
    const directory = await tree('local', ['package.json'], { push: false });

    await expect(merge(directory)).resolves.toMatchObject({
      held: ['the pushed branch is not the verified commit'],
    });
    await expect(calls()).resolves.toBe('');
  });

  it('holds a Gitea repo whose checks were left to CI', async () => {
    const directory = await tree('ci', ['package.json']);
    const result = await merge(directory, { ci: true });

    expect(result.queued).toBeUndefined();
    await expect(calls()).resolves.toBe('');
  });

  it('merges a GitHub pull request at the verified commit', async () => {
    const directory = await tree('hub', ['package.json']);
    const head = git(directory, 'rev-parse', 'HEAD').trim();

    await merge(directory, { ci: true, github: true });

    await expect(calls()).resolves.toContain(
      `gh pr merge 7 --repo a/b --squash --match-head-commit ${head}\n`,
    );
  });

  it.each([
    ['a failed check', 'echo lint fail; exit 1'],
    ['no check yet', 'echo no checks reported; exit 1'],
  ])('does not merge on GitHub with %s', async (_, checks) => {
    await stub('gh', checks);
    const directory = await tree('red', ['package.json']);
    const result = await merge(directory, { ci: true, github: true });

    expect(result.queued).toBeUndefined();
    await expect(calls()).resolves.not.toContain('pr merge');
  });

  it('reads the number of the pull request it opens', async () => {
    await expect(
      openGithubPull(base, 'a/b', ['main', BRANCH, 'title', 'body']),
    ).resolves.toStrictEqual({ number: '7' });
  });
});
