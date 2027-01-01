// The verify phase of audit-ship: apply a lockfile's fix in a scratch worktree,
// check that nothing got worse, and commit what passed.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { climb, critical, runRecipe } from './audit-fix.mjs';
import { attempt, lintCounts, readJson, rose } from './audit-lint.mjs';
import { nodePinProblems } from './audit-node-pins.mjs';
import { git } from './audit-sweep.mjs';
import { compare, lockedVersions, workspacesOf } from './pickup-sweep.mjs';

const run = promisify(execFile);
const MANIFEST = /(?:^|\/)package(?:-lock)?\.json$/u;
const CLEARED = new Set(['clean', 'refresh', 'upgrade', 'recipe']);

export const slug = (name) => name.replaceAll('/', '__');
// Unlike `git` from the sweep, hooks stay on: the commit-time secret scan and
// the push guard must run.
export const gitWithHooks = (directory, ...arguments_) =>
  run('git', ['-C', directory, ...arguments_]);

const prettierIn = (directory) =>
  path.join(directory, 'node_modules/.bin/prettier');

// npm rewrites a manifest in its own style, expanding short arrays. Only one
// that prettier already agreed with is handed back to it. npm writes only the
// manifest beside the lockfile and its workspaces': a repo that stores packages
// as data has tens of thousands more, and checking those takes hours.
export const cleanManifests = async (directory) => {
  const clean = new Map();
  if (!existsSync(prettierIn(directory))) {
    return clean;
  }
  const lock = await readJson(path.join(directory, 'package-lock.json'));
  for (const workspace of ['', ...workspacesOf(lock)]) {
    const file = path.join(directory, workspace, 'package.json');
    if (existsSync(file)) {
      const { code } = await attempt(directory, [
        prettierIn(directory),
        '--check',
        file,
      ]);
      if (code === 0) {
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
      await attempt(directory, [prettierIn(directory), '--write', file]);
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

const lintProblems = (before, after) => {
  if (!before.lint || before.lint.errors === null) {
    return [];
  }
  if (!after.lint || after.lint.errors === null) {
    return ['eslint no longer runs'];
  }
  return after.lint.fatal > before.lint.fatal
    ? ['eslint can no longer parse some files']
    : [];
};

const scriptProblems = (before, after) => {
  const found = [];
  const failed = Object.entries(after.scripts).filter(([, code]) => code !== 0);
  for (const [name] of failed) {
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

const LINT_CONFIG = /(?:^|\s)(?:mikey-pro|@mikey-pro\/eslint-config[^@\s]*)@/u;

/**
 * Why nothing shows the upgrade was linted, else undefined. A repo that could not
 * lint before either has not been checked: that is not a pass.
 */
export const unlinted = ({ lint }, specs = []) => {
  if (!lint) {
    // No eslint at all is fine only when the bump does not bring one.
    return specs.some((spec) => LINT_CONFIG.test(spec))
      ? 'lint did not run: no eslint to run'
      : undefined;
  }
  return lint.errors === null
    ? `lint did not run: ${lint.error?.split('\n')[0] ?? 'no report'}`
    : undefined;
};

/** Why the change must not merge as it is; empty means go. */
export const problems = (before, after) => {
  if (before.timedOut || after.timedOut) {
    // A cut-off measure says nothing about the change, either way.
    return ['a check ran out of time; run again'];
  }
  if (after.install !== 0) {
    return ['install fails'];
  }
  return [...lintProblems(before, after), ...scriptProblems(before, after)];
};

// Records each check's exit status, and its output when it fails, on `result`.
const runScripts = async (directory, result) => {
  const { scripts = {} } = await readJson(path.join(directory, 'package.json'));
  const present = ['typecheck', 'build', 'test'].filter(
    (name) => scripts[name],
  );
  for (const name of present) {
    const outcome = await attempt(directory, ['npm', 'run', name]);
    result.scripts[name] = outcome.code;
    if (outcome.timedOut) {
      result.timedOut = true;
    }
    if (outcome.code !== 0) {
      result.log += `\n[${name}] ${outcome.output.slice(-1500)}`;
    }
  }
};

const measure = async (directory, { full, lint }) => {
  const install = await attempt(directory, [
    'npm',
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
    await runScripts(directory, result);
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

// A verify being redone because the base moved: the worktree and branch are our
// own earlier work. Both go; true when the branch had already been pushed.
const discard = async (repo, tree, { branch, local }) => {
  if (existsSync(tree)) {
    await gitWithHooks(repo, 'worktree', 'remove', '--force', tree);
  }
  const existing = await git(repo, 'branch', '--list', branch);
  if (existing.trim() !== '') {
    await gitWithHooks(repo, 'branch', '-D', branch);
  }
  if (local) {
    return false;
  }
  const head = `refs/heads/${branch}`;
  const pushed = await git(repo, 'ls-remote', 'origin', head);
  return pushed.trim() !== '';
};

// Brings the pushed branch up to the base with the base's own package files, for
// the fix to be applied afresh, so that the next push is a normal one.
const takeBase = async (tree, base, start) => {
  const merge = ['merge', '--quiet', '--no-ff', '--no-commit', '-X', 'theirs'];
  await gitWithHooks(tree, ...merge, start);
  const differ = await git(tree, 'diff', '--name-only', start);
  const files = differ.split('\n').filter((file) => MANIFEST.test(file));
  if (files.length > 0) {
    await git(tree, 'checkout', '--quiet', start, '--', ...files);
    await gitWithHooks(tree, 'add', '--', ...files);
  }
  const message = `chore: merge ${base} to redo the package files`;
  await gitWithHooks(tree, 'commit', '--quiet', '--allow-empty', '-m', message);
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

const replay = async (directory, commands, goal) => {
  await runRecipe(directory, commands);
  const findings = await goal.findings(directory);
  return {
    findings,
    specs: commands.map((arguments_) => arguments_.join(' ')),
    tier: findings.length === 0 ? 'recipe' : 'stuck',
  };
};

// Measures one lockfile before and after its fix, and records both on `outcome`.
// Resolves to true when either measure ran out of time.
const verifyLockfile = async (
  { lockfile, specs },
  { commands, goal, outcome, tree },
) => {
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
  // What the first build left (output that carries its own eslint config, say)
  // would be measured as part of the bump. This is our own scratch worktree.
  await git(tree, 'clean', '--quiet', '-fdx');
  const step = commands
    ? await replay(directory, commands, goal)
    : await goal.climb(directory);
  if (!CLEARED.has(step.tier)) {
    outcome.held.push(`${lockfile}: ${goal.left(step.findings)}`);
    return false;
  }
  const after = await measure(directory, checks);
  await reformat(directory, clean);
  outcome.held.push(
    ...problems(before, after).map((why) => `${lockfile}: ${why}`),
    ...(await nodePinProblems(tree, lockfile)),
  );
  const why =
    checks.lint && after.install === 0
      ? unlinted(after, step.specs)
      : undefined;
  if (why) {
    outcome.unverified.push(`${lockfile}: ${why}`);
  }
  outcome.locks.push({
    after,
    before,
    lockfile,
    rose: rose(before.lint, after.lint),
    specs: step.specs,
  });
  return Boolean(before.timedOut || after.timedOut);
};

const commitChanges = async (tree, goal, outcome) => {
  const status = await git(tree, 'diff', '--name-only');
  const changed = status.split('\n').filter((file) => MANIFEST.test(file));
  if (changed.length === 0) {
    outcome.held.push('nothing to change: the default branch is clean');
  } else {
    await gitWithHooks(tree, 'add', '--', ...changed);
    await gitWithHooks(tree, 'commit', '--quiet', '-m', goal.title);
    outcome.ready = true;
  }
};

export const verifyRepo = async (context) => {
  const { goal, out, plan, recipes, redo, root } = context;
  const repo = path.join(root, plan.repo);
  const tree = path.join(out, 'wt', slug(plan.repo));
  const outcome = {
    held: [],
    locks: [],
    repo: plan.repo,
    unverified: [],
  };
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
  const { branch } = goal;
  const pushed = redo && (await discard(repo, tree, { branch, local }));
  const from = pushed ? `origin/${branch}` : start;
  await addWorktree(repo, tree, { branch, start: from });
  if (pushed) {
    await takeBase(tree, base, start);
  }
  const workflows = await git(
    tree,
    'ls-files',
    '.gitea/workflows',
    '.github/workflows',
  );
  outcome.ci = workflows.trim() !== '';
  const ranOut = [];
  for (const lock of plan.lockfiles) {
    const commands = recipe(lock.lockfile);
    const context = { commands, goal, outcome, tree };
    ranOut.push(await verifyLockfile(lock, context));
  }
  if (ranOut.includes(true)) {
    outcome.timedOut = true;
    outcome.stale = redo;
  }
  if (outcome.held.length === 0 && outcome.unverified.length === 0) {
    await commitChanges(tree, goal, outcome);
  }
  for (const { lockfile } of plan.lockfiles) {
    await dropModules(path.join(tree, path.dirname(lockfile)));
  }
  return outcome;
};
