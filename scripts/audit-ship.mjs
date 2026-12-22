#!/usr/bin/env node
// Turns an audit-fix plan into one branch and one pull request per repository.
//
//   verify: in a scratch worktree of the default branch, apply the fix, check
//           that nothing got worse, and commit what passed.
//   open:   push, open the pull request and run `cicd ready`, which queues it
//           to merge once CI passes. A repo with no CI is left open, with the
//           merge command `cicd ready` printed. A repo with no remote has no
//           pull request: its branch is fast-forwarded into the checkout.
//   status: ask each pull request whether it merged; exit 1 while any has not.
//
//   node scripts/audit-ship.mjs verify|open|status --plan DIR
//                [--only NAME,NAME] [--skip PREFIX,PREFIX] [--jobs N]
//                [--recipes FILE] [--urgent NAME,NAME]
//
// A recipe is for a lockfile the ladder cannot clear: FILE maps "repo/lockfile"
// to a list of npm argument lists, proven by hand in a scratch copy first.
//
// A repo with a result file under DIR/results is not done again.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

import { climb, critical, npm } from './audit-fix.mjs';
import { nodePinProblems } from './audit-node-pins.mjs';
import { git, pool } from './audit-sweep.mjs';

const run = promisify(execFile);
const BRANCH = 'fix/audit-critical-advisories';
const TITLE = 'fix(deps): clear critical npm advisories';
const MINUTE = 60_000;
const CLEARED = new Set(['clean', 'refresh', 'upgrade', 'recipe']);

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const slug = (name) => name.replaceAll('/', '__');
// Unlike `git` from the sweep, hooks stay on: the commit-time secret scan and
// the push guard must run.
const gitWithHooks = (directory, ...arguments_) =>
  run('git', ['-C', directory, ...arguments_]);

// Exit status instead of a throw: a failing check is a result to compare.
const attempt = async (cwd, command, arguments_, minutes = 15) => {
  try {
    const { stderr, stdout } = await run(command, arguments_, {
      cwd,
      env: { ...process.env, CI: 'true' },
      maxBuffer: 256 * 1024 * 1024,
      timeout: minutes * MINUTE,
    });
    return { code: 0, output: `${stdout}${stderr}`, stdout };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 124,
      output: `${error.stdout ?? ''}${error.stderr ?? error.message}`,
      stdout: error.stdout ?? '',
    };
  }
};

// `fatal` counts files eslint could not parse at all. A null result means no
// eslint; null counts mean it wrote no report.
const lintCounts = async (directory) => {
  const binary = path.join(directory, 'node_modules/.bin/eslint');
  if (!existsSync(binary)) {
    return null;
  }
  const report = path.join(directory, '.audit-lint.json');
  const { code } = await attempt(directory, binary, [
    '.',
    '--format',
    'json',
    '--output-file',
    report,
  ]);
  if (!existsSync(report)) {
    return { code, errors: null, fatal: null };
  }
  const results = await readJson(report);
  await rm(report);
  const total = (key) => results.reduce((sum, file) => sum + file[key], 0);
  return {
    code,
    errors: total('errorCount'),
    fatal: total('fatalErrorCount'),
  };
};

/** Upgrades beyond the lint tooling can change what the code itself does. */
export const needsFullCheck = (specs = []) =>
  specs.some(
    (spec) => !/^(?:mikey-pro|@mikey-pro\/[^@]+|stylelint)@/u.test(spec),
  );

/** Why the change must not merge as it is; empty means go. */
export const problems = (before, after) => {
  if (after.install !== 0) {
    return ['install fails'];
  }
  const found = [];
  if (before.lint && before.lint.errors !== null) {
    if (!after.lint || after.lint.errors === null) {
      found.push('eslint no longer runs');
    } else if (after.lint.fatal > before.lint.fatal) {
      found.push('eslint can no longer parse some files');
    }
  }
  for (const [name, code] of Object.entries(after.scripts)) {
    if (code === 0) {
      continue;
    }
    if (before.install !== 0) {
      // Nothing ran before, so nothing shows the failure is an old one.
      found.push(
        `${name} fails and the old install could not show it did before`,
      );
    } else if (before.scripts[name] === 0) {
      found.push(`${name} now fails`);
    }
  }
  return found;
};

const measure = async (directory, { full, lint }) => {
  const install = await attempt(directory, 'npm', [
    'ci',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
  ]);
  const result = { install: install.code, log: '', scripts: {} };
  if (install.code !== 0) {
    result.log = install.output.slice(-1500);
    return result;
  }
  if (lint) {
    result.lint = await lintCounts(directory);
  }
  if (full) {
    const { scripts = {} } = await readJson(
      path.join(directory, 'package.json'),
    );
    for (const name of ['typecheck', 'build', 'test']) {
      if (scripts[name]) {
        const outcome = await attempt(directory, 'npm', ['run', name]);
        result.scripts[name] = outcome.code;
        if (outcome.code !== 0) {
          result.log += `\n[${name}] ${outcome.output.slice(-1500)}`;
        }
      }
    }
  }
  return result;
};

const dropModules = (directory) =>
  rm(path.join(directory, 'node_modules'), { force: true, recursive: true });

const addWorktree = async (repo, tree, start) => {
  if (existsSync(tree)) {
    // An interrupted run left it: put its edits back. A tree on any other
    // commit would carry unrelated changes into the fix.
    const at = await git(tree, 'rev-parse', 'HEAD');
    if (at !== (await git(tree, 'rev-parse', start))) {
      throw new Error(`leftover worktree is not at ${start}: ${tree}`);
    }
    await git(tree, 'checkout', '--quiet', start, '--', '.');
    return;
  }
  // The branch of an earlier sweep goes only when every commit on it landed.
  if ((await git(repo, 'branch', '--list', BRANCH)).trim() !== '') {
    const pending = await git(repo, 'cherry', start, BRANCH);
    if (/^\+/mu.test(pending)) {
      throw new Error(`${BRANCH} holds commits that are not in ${start}`);
    }
    await gitWithHooks(repo, 'branch', '-D', BRANCH);
  }
  await gitWithHooks(
    repo,
    'worktree',
    'add',
    '--quiet',
    '-b',
    BRANCH,
    tree,
    start,
  );
};

/** The default branch and the ref to build on; no remote means a local repo. */
const startingPoint = async (repo) => {
  if ((await git(repo, 'remote')).trim() === '') {
    const base = (await git(repo, 'branch', '--show-current')).trim();
    return { base, local: true, start: base };
  }
  await git(repo, 'fetch', '--quiet', 'origin');
  const head = await git(
    repo,
    'symbolic-ref',
    '--short',
    'refs/remotes/origin/HEAD',
  ).catch(() => 'origin/main');
  const base = head.trim().replace(/^origin\//u, '');
  return { base, local: false, start: `origin/${base}` };
};

// Fast-forward only: newer commits, or uncommitted edits to the same files, stop
// it.
const mergeLocal = async (root, { base, repo }) => {
  const checkout = path.join(root, repo);
  const current = (await git(checkout, 'branch', '--show-current')).trim();
  if (current !== base) {
    return { note: `checkout is on ${current}, not ${base}`, repo };
  }
  await gitWithHooks(checkout, 'merge', '--ff-only', '--quiet', BRANCH);
  return { local: true, queued: true, repo };
};

const replay = async (directory, commands) => {
  for (const arguments_ of commands) {
    await npm(directory, ...arguments_);
  }
  const findings = await critical(directory);
  return {
    findings,
    specs: commands.map((arguments_) => arguments_.join(' ')),
    tier: findings.length === 0 ? 'recipe' : 'stuck',
  };
};

const verifyRepo = async ({ out, plan, recipes, root }) => {
  const repo = path.join(root, plan.repo);
  const tree = path.join(out, 'wt', slug(plan.repo));
  const outcome = { held: [], locks: [], repo: plan.repo };
  const recipe = (lockfile) => recipes[`${plan.repo}/${lockfile}`];
  if (
    plan.lockfiles.some(
      (lock) => !CLEARED.has(lock.tier) && !recipe(lock.lockfile),
    )
  ) {
    return { ...outcome, held: ['the plan does not clear every lockfile'] };
  }
  const { base, local, start } = await startingPoint(repo);
  Object.assign(outcome, { base, local });
  await addWorktree(repo, tree, start);
  const workflows = await git(
    tree,
    'ls-files',
    '.gitea/workflows',
    '.github/workflows',
  );
  outcome.ci = workflows.trim() !== '';
  for (const { lockfile, specs } of plan.lockfiles) {
    const commands = recipe(lockfile);
    const directory = path.join(tree, path.dirname(lockfile));
    // In-range refreshes only need to install; CI runs the rest where it exists.
    const checks = {
      full: !outcome.ci && (Boolean(commands) || needsFullCheck(specs)),
      lint: Boolean(commands ?? specs),
    };
    const before = await measure(directory, checks);
    await dropModules(directory);
    const step = commands
      ? await replay(directory, commands)
      : await climb(directory);
    if (!CLEARED.has(step.tier)) {
      outcome.held.push(`${lockfile}: ${step.findings.length} critical left`);
      continue;
    }
    const after = await measure(directory, checks);
    outcome.held.push(
      ...problems(before, after).map((why) => `${lockfile}: ${why}`),
      ...(await nodePinProblems(tree, lockfile)),
    );
    outcome.locks.push({ after, before, lockfile, specs: step.specs });
  }
  if (outcome.held.length === 0) {
    const status = await git(tree, 'diff', '--name-only');
    const changed = status
      .split('\n')
      .filter((file) => /(?:^|\/)package(?:-lock)?\.json$/u.test(file));
    if (changed.length === 0) {
      outcome.held.push('nothing to change: the default branch is clean');
    } else {
      await gitWithHooks(tree, 'add', '--', ...changed);
      await gitWithHooks(tree, 'commit', '--quiet', '-m', TITLE);
      outcome.ready = true;
    }
  }
  for (const { lockfile } of plan.lockfiles) {
    await dropModules(path.join(tree, path.dirname(lockfile)));
  }
  return outcome;
};

const describeChange = (locks) =>
  [
    'Clears every critical npm advisory on the default branch.',
    '',
    ...locks.map(
      (lock) =>
        `- ${lock.lockfile}: ${lock.specs?.join(' ') ?? 'in-range lockfile refresh'}`,
    ),
  ].join('\n');

const openPull = async (tree, name) => {
  const listed = await attempt(tree, 'gitea-api', [
    '--json',
    'raw',
    'GET',
    `/repos/${name}/pulls?state=open&limit=50`,
  ]);
  if (listed.code !== 0) {
    return;
  }
  const pulls = JSON.parse(listed.stdout);
  return pulls.find((pull) => pull.head.ref === BRANCH)?.number.toString();
};

const openRepo = async ({ out, outcome, urgent }) => {
  const tree = path.join(out, 'wt', slug(outcome.repo));
  const remote = (await git(tree, 'remote', 'get-url', 'origin')).trim();
  const name = remote
    .replace(/\.git$/u, '')
    .split(/[/:]/u)
    .slice(-2)
    .join('/');
  const result = { name, repo: outcome.repo };
  if (remote.includes('github.com')) {
    return { ...result, note: 'GitHub repo: open and merge by hand' };
  }
  await gitWithHooks(tree, 'push', '--quiet', '-u', 'origin', BRANCH);
  const created = await attempt(tree, 'gitea-api', [
    '--repo',
    name,
    '--json',
    'create-pr',
    outcome.base,
    BRANCH,
    TITLE,
    describeChange(outcome.locks),
  ]);
  result.pr = /"number":\s*(?<number>\d+)/u.exec(created.output)?.groups.number;
  // A second run finds the pull request the first one opened.
  result.pr ??= await openPull(tree, name);
  if (!result.pr) {
    return { ...result, note: `PR not created: ${created.output.slice(-300)}` };
  }
  // `high` sits below anything blocking a client. Only the named repos jump the
  // queue: the rest are dev tooling and must not crowd out other work.
  if (urgent.includes(outcome.repo)) {
    await attempt(tree, 'hey-shiftop', [
      'priority',
      'add',
      result.pr,
      '--repo',
      name,
      '--level',
      'high',
      '--why',
      'security',
      '--reason',
      'critical npm advisories',
    ]);
  }
  // A plain `ready` merges without deploying.
  const ready = await attempt(tree, 'cicd', ['ready', result.pr], 30);
  result.queued = ready.code === 0;
  if (ready.code === 2) {
    result.mergeCommand = ready.output
      .split('\n')
      .find((line) => line.includes('gitea-api --repo'))
      ?.trim();
  }
  result.note = result.queued ? '' : ready.output.slice(-800);
  return result;
};

/** `merged`, or the state of the CI gate that still holds the pull request. */
const pullState = async ({ name, pr }) => {
  const { stdout } = await attempt(process.cwd(), 'cicd', [
    'status',
    pr,
    '--repo',
    name,
    '--json',
  ]);
  const [pull] = JSON.parse(stdout).prs;
  if (pull.merged) {
    return 'merged';
  }
  return pull.state === 'open' ? (pull.ci_gate?.state ?? 'no CI') : pull.state;
};

const main = async () => {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      jobs: { default: '2', type: 'string' },
      only: { type: 'string' },
      plan: { type: 'string' },
      recipes: { type: 'string' },
      root: {
        default: path.join(os.homedir(), 'Nextcloud/mikmac/dev'),
        type: 'string',
      },
      skip: { type: 'string' },
      urgent: { type: 'string' },
    },
  });
  const [phase] = positionals;
  if (!['open', 'status', 'verify'].includes(phase) || !values.plan) {
    throw new Error('usage: audit-ship.mjs verify|open|status --plan DIR');
  }
  const jobs = Number(values.jobs);
  if (!Number.isInteger(jobs) || jobs < 1) {
    throw new Error('--jobs takes a whole number of 1 or more');
  }
  const out = path.resolve(values.plan);
  const only = values.only?.split(',');
  const skip = values.skip?.split(',') ?? [];
  const plans = (await readJson(path.join(out, 'plan.json'))).filter(
    (plan) =>
      plan.lockfiles.length > 0 &&
      (!only || only.includes(plan.repo)) &&
      !skip.some((prefix) => plan.repo.startsWith(prefix)),
  );
  const recipes = values.recipes ? await readJson(values.recipes) : {};
  const resultFile = (step, plan) =>
    path.join(out, 'results', `${step}-${slug(plan.repo)}.json`);
  await mkdir(path.join(out, 'results'), { recursive: true });
  const urgent = values.urgent?.split(',') ?? [];

  if (phase === 'status') {
    const states = [];
    await pool(plans, jobs, async (plan) => {
      const file = resultFile('open', plan);
      const opened = existsSync(file) ? await readJson(file) : {};
      if (opened.pr) {
        const state = await pullState(opened).catch(() => 'unreadable');
        states.push({ ...opened, state });
      }
    });
    for (const { name, pr, state } of states) {
      if (state !== 'merged') {
        console.log(`${state.padEnd(10)} ${name}#${pr}`);
      }
    }
    const merged = states.filter(({ state }) => state === 'merged').length;
    console.log(`${merged} of ${states.length} merged`);
    // Checking nothing is not success.
    process.exitCode = states.length > 0 && merged === states.length ? 0 : 1;
    return;
  }

  await pool(plans, jobs, async (plan) => {
    if (existsSync(resultFile(phase, plan))) {
      return;
    }
    let result;
    try {
      if (phase === 'verify') {
        result = await verifyRepo({ out, plan, recipes, root: values.root });
      } else {
        const verified = resultFile('verify', plan);
        const outcome = existsSync(verified) ? await readJson(verified) : {};
        if (!outcome.ready) {
          return;
        }
        result = outcome.local
          ? await mergeLocal(values.root, outcome)
          : await openRepo({ out, outcome, urgent });
      }
    } catch (error) {
      result = {
        held: [(error.stderr || error.message).trim().slice(-600)],
        repo: plan.repo,
      };
    }
    await writeFile(resultFile(phase, plan), JSON.stringify(result, null, 2));
    const passed = result.ready || result.queued;
    const why =
      result.held?.join('; ') ??
      (result.mergeCommand
        ? `PR ${result.pr} waits for a no-CI merge`
        : result.note?.trimEnd().split('\n').at(-1));
    console.log(
      `${passed ? 'ok  ' : 'HELD'} ${plan.repo} ${passed ? '' : why}`.trimEnd(),
    );
  });
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
