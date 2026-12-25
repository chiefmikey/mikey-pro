#!/usr/bin/env node
// Turns an audit-fix plan into one branch and one pull request per repository.
//
//   verify: in a scratch worktree of the default branch, apply the fix, check
//           that nothing got worse, and commit what passed. Lint rules that
//           now report more errors are named, but hold nothing.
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
// DIR/recipes.json is used when --recipes is not given.
//
// The job is clearing critical advisories, unless DIR/goal.json says otherwise.
// pickup-plan.mjs writes { "kind": "pickup", "version": "X.Y.Z" } there, to move
// mikey-pro to that release. --urgent is for security work only.
//
// A repo with a result file under DIR/results is not done again, except after a
// verify that ran out of time, or an open that neither queued the pull request
// nor printed its merge command.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

import { climb, critical, npm } from './audit-fix.mjs';
import { nodePinProblems } from './audit-node-pins.mjs';
import { git, pool } from './audit-sweep.mjs';
import { compare, lockedVersions } from './pickup-sweep.mjs';

const run = promisify(execFile);
const MINUTE = 60_000;
const CLEARED = new Set(['clean', 'refresh', 'upgrade', 'recipe']);
const FORMATTER = path.join(import.meta.dirname, 'lint-counts-formatter.mjs');
const ESLINT_CONFIG = /^eslint\.config\.[cm]?[jt]s$/u;

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));
const slug = (name) => name.replaceAll('/', '__');
// Unlike `git` from the sweep, hooks stay on: the commit-time secret scan and
// the push guard must run.
const gitWithHooks = (directory, ...arguments_) =>
  run('git', ['-C', directory, ...arguments_]);

// A loaded machine runs everything slower, and a healthy repo must not be held
// for that: the limit grows with the load per core, up to eight times.
export const timeLimit = (minutes, load, cpus) =>
  minutes * MINUTE * Math.min(8, Math.max(1, load / cpus));

// Exit status instead of a throw: a failing check is a result to compare.
export const attempt = async (cwd, command, arguments_, minutes = 15) => {
  try {
    const { stderr, stdout } = await run(command, arguments_, {
      cwd,
      env: { ...process.env, CI: 'true' },
      maxBuffer: 256 * 1024 * 1024,
      timeout: Math.round(
        timeLimit(minutes, os.loadavg()[0], os.availableParallelism()),
      ),
    });
    return { code: 0, output: `${stdout}${stderr}`, stdout, timedOut: false };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 124,
      output: `${error.stdout ?? ''}${error.stderr ?? error.message}`,
      stdout: error.stdout ?? '',
      // Also set when the output overflows, which more time would not fix.
      timedOut:
        Boolean(error.killed) &&
        error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
    };
  }
};

// Errors per rule id. A file eslint could not parse has no rule.
const byRule = (results) => {
  const rules = {};
  for (const { messages } of results) {
    for (const { fatal, ruleId, severity } of messages) {
      if (severity === 2) {
        const rule = fatal ? 'parse error' : (ruleId ?? 'no rule');
        rules[rule] = (rules[rule] ?? 0) + 1;
      }
    }
  }
  return rules;
};

// The root when it has a config, else each tracked folder that has one. A folder
// at or under another lockfile belongs to that one.
const lintFolders = async (directory) => {
  const names = await readdir(directory);
  if (names.some((name) => ESLINT_CONFIG.test(name))) {
    return ['.'];
  }
  const { stdout } = await attempt(directory, 'git', [
    'ls-files',
    '--',
    '*eslint.config.*',
    '*package-lock.json',
  ]);
  const tracked = stdout.split('\n');
  const others = tracked
    .filter((file) => path.basename(file) === 'package-lock.json')
    .map((file) => path.dirname(file))
    .filter((folder) => folder !== '.');
  const folders = tracked
    .filter((file) => ESLINT_CONFIG.test(path.basename(file)))
    .map((file) => path.dirname(file))
    .filter((folder) =>
      others.every((other) => !`${folder}/`.startsWith(`${other}/`)),
    );
  return folders.length > 0 ? [...new Set(folders)] : ['.'];
};

// eslint puts its reason under a version banner and above a stack trace, so
// there the tail of the output would be stack frames.
const lintFailure = (output) => {
  const [, message] = output.split(/^ESLint: .*$/mu);
  return message === undefined
    ? output.trim().slice(-300).trim()
    : message
        .replaceAll(/^\s+at .*$/gmu, '')
        .trim()
        .slice(0, 300);
};

const eslintIn = (directory) =>
  path.join(directory, 'node_modules/.bin/eslint');

const lintFolder = async (cwd, binary) => {
  const report = path.join(cwd, '.audit-lint.json');
  const { code, output, timedOut } = await attempt(cwd, binary, [
    '.',
    '--format',
    FORMATTER,
    '--output-file',
    report,
  ]);
  if (!existsSync(report)) {
    const error = timedOut
      ? 'eslint ran out of time'
      : lintFailure(output) || `eslint exited ${code}`;
    const failed = { code, error, errors: null, fatal: null };
    return timedOut ? { ...failed, timedOut } : failed;
  }
  const results = await readJson(report);
  await rm(report);
  return { code, results };
};

// Whether git tracks each file. What a build writes is linted like any other file
// but is not in the clean checkout CI lints, and it appears between the two
// measures. Outside a git checkout everything counts.
const trackedFilter = async (directory) => {
  const { code, stdout } = await attempt(directory, 'git', [
    'ls-files',
    '--others',
    '--directory',
    '-z',
  ]);
  const untracked = code === 0 ? stdout.split('\0').filter(Boolean) : [];
  const root = await realpath(directory);
  return ({ filePath }) => {
    if (!filePath) {
      return true;
    }
    const name = path.relative(root, filePath).split(path.sep).join('/');
    return !untracked.some((entry) =>
      entry.endsWith('/') ? name.startsWith(entry) : name === entry,
    );
  };
};

// `fatal` counts files eslint could not parse at all. A null result means no
// eslint; null counts mean a run wrote no report, and `error` says why.
export const lintCounts = async (directory) => {
  const folders = await lintFolders(directory);
  const runs = folders.map((folder) => {
    const cwd = path.join(directory, folder);
    const own = eslintIn(cwd);
    return { binary: existsSync(own) ? own : eslintIn(directory), cwd };
  });
  if (!runs.some(({ binary }) => existsSync(binary))) {
    return null;
  }
  const results = [];
  let code = 0;
  for (const { binary, cwd } of runs) {
    const linted = await lintFolder(cwd, binary);
    if (!linted.results) {
      return linted;
    }
    code = Math.max(code, linted.code);
    results.push(...linted.results);
  }
  const counted = results.filter(await trackedFilter(directory));
  const total = (key) => counted.reduce((sum, file) => sum + file[key], 0);
  return {
    code,
    errors: total('errorCount'),
    fatal: total('fatalErrorCount'),
    rules: byRule(counted),
  };
};

/** `{ rule: [before, after] }` for what rose; nothing without both reports. */
export const rose = (before, after) =>
  before?.rules && after?.rules
    ? Object.fromEntries(
        Object.entries(after.rules)
          .map(([rule, count]) => [rule, [before.rules[rule] ?? 0, count]])
          .filter(([, [was, now]]) => now > was),
      )
    : undefined;

// One note per lockfile that has something to say, naming the lockfile only when
// there is more than one. Only a verify result has locks.
const lockNotes = (locks, label, textOf) => {
  const noted = (locks ?? []).filter((lock) => textOf(lock));
  return noted
    .map((lock) => {
      const where = noted.length > 1 ? ` (${lock.lockfile})` : '';
      return `${label}${where}: ${textOf(lock)}`;
    })
    .join('; ');
};

const risenRules = (lock) =>
  Object.entries(lock.rose ?? {})
    .map(([rule, [was, now]]) => `${rule} ${was}->${now}`)
    .join(', ');

const lintError = (lock) => lock.after.lint?.error?.split('\n')[0];

const prettierIn = (directory) =>
  path.join(directory, 'node_modules/.bin/prettier');

// npm rewrites a manifest in its own style, expanding short arrays. Only one
// that prettier already agreed with is handed back to it.
export const cleanManifests = async (directory) => {
  const clean = new Map();
  if (!existsSync(prettierIn(directory))) {
    return clean;
  }
  const tracked = await git(directory, 'ls-files', '--', '*package.json');
  for (const name of tracked.split('\n')) {
    if (path.basename(name) === 'package.json') {
      const { code } = await attempt(directory, prettierIn(directory), [
        '--check',
        name,
      ]);
      if (code === 0) {
        const file = path.join(directory, name);
        clean.set(file, await readFile(file, 'utf8'));
      }
    }
  }
  return clean;
};

// A prettier that is gone or fails leaves the file as npm wrote it.
export const reformat = async (directory, clean) => {
  if (!existsSync(prettierIn(directory))) {
    return;
  }
  for (const [file, original] of clean) {
    if ((await readFile(file, 'utf8')) !== original) {
      await attempt(directory, prettierIn(directory), ['--write', file]);
    }
  }
};

const SECURITY = {
  branch: 'fix/audit-critical-advisories',
  climb,
  findings: critical,
  left: (findings) => `${findings.length} critical left`,
  summary: 'Clears every critical npm advisory on the default branch.',
  title: 'fix(deps): clear critical npm advisories',
};

// What is still locked below `version`. No mikey-pro at all means the uninstall
// worked and the install did not.
const stillBehind = async (directory, version) => {
  const file = path.join(directory, 'package-lock.json');
  const locked = lockedVersions(await readFile(file, 'utf8'));
  if (locked.length === 0) {
    return ['no mikey-pro package is locked'];
  }
  return locked
    .filter((found) => compare(found.version, version) < 0)
    .map((found) => `${found.name}@${found.version} is still below ${version}`);
};

/** What a plan is for, from its goal.json; undefined is the security job. */
export const goalFor = (data) => {
  if (data === undefined) {
    return SECURITY;
  }
  if (data?.kind !== 'pickup') {
    throw new Error(`unknown goal kind: ${data?.kind}`);
  }
  const { version } = data;
  if (!/^\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error(`goal version is not X.Y.Z: ${version}`);
  }
  // No `climb`: the advisory ladder must not stand in for a missing recipe.
  return {
    branch: `chore/mikey-pro-${version}`,
    findings: (directory) => stillBehind(directory, version),
    kind: 'pickup',
    left: (findings) => findings.join(', '),
    summary: `Moves the shared lint and format config to ${version}.`,
    title: `chore(deps): move mikey-pro to ${version}`,
  };
};

/** Upgrades beyond the lint tooling can change what the code itself does. */
export const needsFullCheck = (specs = []) =>
  specs.some(
    (spec) => !/^(?:mikey-pro|@mikey-pro\/[^@]+|stylelint)@/u.test(spec),
  );

/** Why the change must not merge as it is; empty means go. */
export const problems = (before, after) => {
  if (before.timedOut || after.timedOut) {
    // A cut-off measure says nothing about the change, either way.
    return ['a check ran out of time; run again'];
  }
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
  if (install.timedOut) {
    result.timedOut = true;
  }
  if (install.code !== 0) {
    result.log = install.output.slice(-1500);
    return result;
  }
  if (lint) {
    result.lint = await lintCounts(directory);
    if (result.lint?.timedOut) {
      result.timedOut = true;
    }
  }
  if (full) {
    const { scripts = {} } = await readJson(
      path.join(directory, 'package.json'),
    );
    for (const name of ['typecheck', 'build', 'test']) {
      if (scripts[name]) {
        const outcome = await attempt(directory, 'npm', ['run', name]);
        result.scripts[name] = outcome.code;
        if (outcome.timedOut) {
          result.timedOut = true;
        }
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

const addWorktree = async (repo, tree, { branch, start }) => {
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
  const existing = await git(repo, 'branch', '--list', branch);
  if (existing.trim() !== '') {
    const pending = await git(repo, 'cherry', start, branch);
    if (/^\+/mu.test(pending)) {
      throw new Error(`${branch} holds commits that are not in ${start}`);
    }
    await gitWithHooks(repo, 'branch', '-D', branch);
  }
  await gitWithHooks(
    repo,
    'worktree',
    'add',
    '--quiet',
    '-b',
    branch,
    tree,
    start,
  );
};

/** The default branch and the ref to build on; no remote means a local repo. */
const startingPoint = async (repo) => {
  const remotes = await git(repo, 'remote');
  if (remotes.trim() === '') {
    const shown = await git(repo, 'branch', '--show-current');
    const base = shown.trim();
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
const mergeLocal = async (root, { base, repo }, { branch }) => {
  const checkout = path.join(root, repo);
  const shown = await git(checkout, 'branch', '--show-current');
  const current = shown.trim();
  if (current !== base) {
    return { note: `checkout is on ${current}, not ${base}`, repo };
  }
  await gitWithHooks(checkout, 'merge', '--ff-only', '--quiet', branch);
  return { local: true, queued: true, repo };
};

const replay = async (directory, commands, goal) => {
  for (const arguments_ of commands) {
    await npm(directory, ...arguments_);
  }
  const findings = await goal.findings(directory);
  return {
    findings,
    specs: commands.map((arguments_) => arguments_.join(' ')),
    tier: findings.length === 0 ? 'recipe' : 'stuck',
  };
};

const verifyRepo = async ({ goal, out, plan, recipes, root }) => {
  const repo = path.join(root, plan.repo);
  const tree = path.join(out, 'wt', slug(plan.repo));
  const outcome = { held: [], locks: [], repo: plan.repo };
  const recipe = (lockfile) => recipes[`${plan.repo}/${lockfile}`];
  if (
    plan.lockfiles.some(
      (lock) =>
        !recipe(lock.lockfile) && !(goal.climb && CLEARED.has(lock.tier)),
    )
  ) {
    return { ...outcome, held: ['the plan does not clear every lockfile'] };
  }
  const { base, local, start } = await startingPoint(repo);
  Object.assign(outcome, { base, local });
  await addWorktree(repo, tree, { branch: goal.branch, start });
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
    // Asked now, while the old install's prettier is still there.
    const clean = await cleanManifests(directory);
    await dropModules(directory);
    const step = commands
      ? await replay(directory, commands, goal)
      : await goal.climb(directory);
    if (!CLEARED.has(step.tier)) {
      outcome.held.push(`${lockfile}: ${goal.left(step.findings)}`);
      continue;
    }
    const after = await measure(directory, checks);
    if (before.timedOut || after.timedOut) {
      outcome.timedOut = true;
    }
    await reformat(directory, clean);
    outcome.held.push(
      ...problems(before, after).map((why) => `${lockfile}: ${why}`),
      ...(await nodePinProblems(tree, lockfile)),
    );
    outcome.locks.push({
      after,
      before,
      lockfile,
      rose: rose(before.lint, after.lint),
      specs: step.specs,
    });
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
      await gitWithHooks(tree, 'commit', '--quiet', '-m', goal.title);
      outcome.ready = true;
    }
  }
  for (const { lockfile } of plan.lockfiles) {
    await dropModules(path.join(tree, path.dirname(lockfile)));
  }
  return outcome;
};

export const describeChange = (locks, { summary }) =>
  [
    summary,
    '',
    ...locks.map(
      (lock) =>
        `- ${lock.lockfile}: ${lock.specs?.join(' ') ?? 'in-range lockfile refresh'}`,
    ),
  ].join('\n');

const openPull = async (tree, name, branch) => {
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
  return pulls.find((pull) => pull.head.ref === branch)?.number.toString();
};

const openRepo = async ({ goal, out, outcome, urgent }) => {
  const tree = path.join(out, 'wt', slug(outcome.repo));
  const url = await git(tree, 'remote', 'get-url', 'origin');
  const remote = url.trim();
  const name = remote
    .replace(/\.git$/u, '')
    .split(/[/:]/u)
    .slice(-2)
    .join('/');
  const result = { name, repo: outcome.repo };
  if (remote.includes('github.com')) {
    return { ...result, note: 'GitHub repo: open and merge by hand' };
  }
  await gitWithHooks(tree, 'push', '--quiet', '-u', 'origin', goal.branch);
  const created = await attempt(tree, 'gitea-api', [
    '--repo',
    name,
    '--json',
    'create-pr',
    outcome.base,
    goal.branch,
    goal.title,
    describeChange(outcome.locks, goal),
  ]);
  result.pr = /"number":\s*(?<number>\d+)/u.exec(created.output)?.groups.number;
  // A second run finds the pull request the first one opened.
  result.pr ??= await openPull(tree, name, goal.branch);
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
  if (ready.timedOut) {
    result.note += '\ncicd ready ran out of time; run open again';
  }
  return result;
};

/** Whether a saved result stands, or the phase is worth running again. */
export const settled = (phase, saved) =>
  phase === 'open'
    ? Boolean(saved.queued || saved.mergeCommand)
    : !saved.timedOut;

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

const readGoal = async (out, urgent) => {
  const file = path.join(out, 'goal.json');
  const goal = goalFor(existsSync(file) ? await readJson(file) : undefined);
  if (goal.kind === 'pickup' && urgent !== undefined) {
    throw new Error('--urgent marks security work, not a mikey-pro pickup');
  }
  return goal;
};

const readRecipes = async (out, flag) => {
  const own = path.join(out, 'recipes.json');
  const file = flag ?? (existsSync(own) ? own : undefined);
  return file ? readJson(file) : {};
};

// The planned repos with something to fix, narrowed by --only and --skip.
const selectPlans = (planned, values) => {
  const only = values.only?.split(',');
  const skip = values.skip?.split(',') ?? [];
  return planned.filter(
    (plan) =>
      plan.lockfiles.length > 0 &&
      (!only || only.includes(plan.repo)) &&
      !skip.some((prefix) => plan.repo.startsWith(prefix)),
  );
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
  const goal = await readGoal(out, values.urgent);
  const planned = await readJson(path.join(out, 'plan.json'));
  const plans = selectPlans(planned, values);
  const recipes = await readRecipes(out, values.recipes);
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
    const file = resultFile(phase, plan);
    if (existsSync(file) && settled(phase, await readJson(file))) {
      return;
    }
    let result;
    try {
      if (phase === 'verify') {
        const { root } = values;
        result = await verifyRepo({ goal, out, plan, recipes, root });
      } else {
        const verified = resultFile('verify', plan);
        const outcome = existsSync(verified) ? await readJson(verified) : {};
        if (!outcome.ready) {
          return;
        }
        result = outcome.local
          ? await mergeLocal(values.root, outcome, goal)
          : await openRepo({ goal, out, outcome, urgent });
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
    const line =
      `${passed ? 'ok  ' : 'HELD'} ${plan.repo} ${passed ? '' : why}`.trimEnd();
    const notes = [
      lockNotes(result.locks, 'rose', risenRules),
      lockNotes(result.locks, 'lint did not run', lintError),
    ];
    console.log([line, ...notes].filter(Boolean).join(' '));
  });
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
