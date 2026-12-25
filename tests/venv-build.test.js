import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const script = path.resolve(import.meta.dirname, '../scripts/venv-build.sh');

const git = (cwd, ...arguments_) =>
  execFileSync(
    'git',
    [
      '-c',
      'maintenance.auto=false',
      '-c',
      'gc.auto=0',
      '-c',
      'core.hooksPath=/dev/null',
      ...arguments_,
    ],
    { cwd, stdio: 'pipe' },
  );

const fakeTool = async (root, says) => {
  const file = path.join(root, '.venv-build/bin/tool');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `#!/bin/sh\necho "${says} $*"\n`);
  await chmod(file, 0o755);
};

const runIn = (root) =>
  spawnSync('bash', [path.join(root, 'scripts/venv-build.sh'), 'tool', 'a b'], {
    cwd: os.tmpdir(),
    encoding: 'utf8',
  });

describe('venv-build', () => {
  let base;
  let main;
  let linked;

  beforeAll(async () => {
    base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'venv-build-')));
    main = path.join(base, 'main');
    linked = path.join(base, 'linked');
    await mkdir(path.join(main, 'scripts'), { recursive: true });
    await copyFile(script, path.join(main, 'scripts/venv-build.sh'));
    git(main, 'init', '-q', '-b', 'main');
    git(main, 'add', 'scripts');
    git(
      main,
      '-c',
      'user.name=t',
      '-c',
      'user.email=t@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-qm',
      'init',
    );
    git(main, 'worktree', 'add', '-q', '-b', 'side', linked);
  });

  afterAll(async () => {
    await rm(base, { force: true, recursive: true });
  });

  it('fails when no checkout has the environment', () => {
    expect(runIn(linked).status).not.toBe(0);
  });

  it('borrows the environment of the main checkout from a worktree', async () => {
    await fakeTool(main, 'main');

    expect(runIn(linked).stdout).toBe('main a b\n');
  });

  it('prefers an environment in its own checkout', async () => {
    await fakeTool(linked, 'linked');

    expect(runIn(linked).stdout).toBe('linked a b\n');
    expect(runIn(main).stdout).toBe('main a b\n');
  });
});
