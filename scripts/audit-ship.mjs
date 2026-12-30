#!/usr/bin/env node
// Turns an audit-fix plan into one branch and one pull request per repository.
//
//   verify: in a scratch worktree of the default branch, apply the fix, check
//           that nothing got worse, and commit what passed. Lint rules that
//           now report more errors are named, but hold nothing. A repo where
//           lint did not run on the upgrade is UNVERIFIED: nothing is committed.
//   open:   push, open the pull request and run `cicd ready`, which queues it
//           to merge once CI passes. A repo with no CI is left open, with the
//           merge command `cicd ready` printed. A repo with no remote has no
//           pull request: its branch is fast-forwarded into the checkout.
//   merge:  merge what `open` could not queue: a Gitea repo with no CI, or a
//           GitHub repo once its checks are green. Only manifest and lockfile
//           changes go in.
//   Before `open` pushes and before `merge` merges, the base is fetched. If any
//   package.json or package-lock.json on it changed since verify, the repo is
//   held: run verify again, then open. That verify starts from the new base. A
//   branch already pushed gets the base merged into it, so the next push is a
//   normal one.
//   status: ask each pull request whether it merged; exit 1 while any has not.
//
//   node scripts/audit-ship.mjs verify|open|merge|status --plan DIR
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
// verify that ran out of time, an open that neither queued the pull request
// nor printed its merge command, a merge that was held, or a hold because the
// base's package files moved.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { attempt, readJson } from './audit-lint.mjs';
import { baseMoved, mergeRepo, openGithubPull } from './audit-merge.mjs';
import { git, pool } from './audit-sweep.mjs';
import {
  gitWithHooks,
  goalFor,
  slug,
  unlinted,
  verifyRepo,
} from './audit-verify.mjs';

export { attempt, lintCounts, rose, timeLimit } from './audit-lint.mjs';
export {
  cleanManifests,
  goalFor,
  needsFullCheck,
  problems,
  reformat,
  unlinted,
} from './audit-verify.mjs';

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
  const listed = await attempt(tree, [
    'gitea-api',
    '--json',
    'raw',
    'GET',
    `/repos/${name}/pulls?state=open&limit=50`,
  ]);
  const pulls = listed.code === 0 ? JSON.parse(listed.stdout) : [];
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
  await git(tree, 'fetch', '--quiet', 'origin');
  const moved = await baseMoved(tree, `origin/${outcome.base}`);
  if (moved) {
    return { ...result, held: [moved], stale: true };
  }
  await gitWithHooks(tree, 'push', '--quiet', '-u', 'origin', goal.branch);
  if (remote.includes('github.com')) {
    const { error, number } = await openGithubPull(tree, name, [
      outcome.base,
      goal.branch,
      goal.title,
      describeChange(outcome.locks, goal),
    ]);
    return number
      ? {
          ...result,
          github: true,
          mergeCommand: `gh pr merge ${number} --repo ${name} --squash`,
          pr: number,
        }
      : { ...result, note: `PR not created: ${error}` };
  }
  const created = await attempt(tree, [
    'gitea-api',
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
    await attempt(tree, [
      'hey-shiftop',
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
  const ready = await attempt(tree, ['cicd', 'ready', result.pr], 30);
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

const SETTLED = {
  merge: (saved) => Boolean(saved.queued),
  open: (saved) => !saved.stale && Boolean(saved.queued || saved.mergeCommand),
  verify: (saved) => !saved.timedOut && !saved.stale,
};

/** Whether a saved result stands, or the phase is worth running again. */
export const settled = (phase, saved) => SETTLED[phase](saved);

/** `merged`, or the state of the CI gate that still holds the pull request. */
const pullState = async ({ github, name, pr }) => {
  if (github) {
    const view = ['gh', 'pr', 'view', pr, '--repo', name, '--json', 'state'];
    const viewed = await attempt(process.cwd(), view);
    return JSON.parse(viewed.stdout).state.toLowerCase();
  }
  const { stdout } = await attempt(process.cwd(), [
    'cicd',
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

// Fast-forward only: newer commits, or uncommitted edits to the same files, stop
// it.
const mergeLocal = async (root, { base, repo }, { branch }) => {
  const checkout = path.join(root, repo);
  const shown = await git(checkout, 'branch', '--show-current');
  const current = shown.trim();
  if (current !== base) {
    return { note: `checkout is on ${current}, not ${base}`, repo };
  }
  const moved = await baseMoved(checkout, base, branch);
  if (moved) {
    return { held: [moved], repo, stale: true };
  }
  await gitWithHooks(checkout, 'merge', '--ff-only', '--quiet', branch);
  return { local: true, queued: true, repo };
};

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

const resultFile = (out, step, plan) =>
  path.join(out, 'results', `${step}-${slug(plan.repo)}.json`);

// The saved result of an earlier step, empty when it has none.
const readResult = async (out, step, plan) => {
  const file = resultFile(out, step, plan);
  return existsSync(file) ? readJson(file) : {};
};

// The base moved under these: neither may stand, so verify and open run again.
const expire = (out, plan) =>
  Promise.all(
    ['verify', 'open'].map(async (step) => {
      const saved = await readResult(out, step, plan);
      if (saved.repo) {
        const file = resultFile(out, step, plan);
        await writeFile(
          file,
          JSON.stringify({ ...saved, stale: true }, null, 2),
        );
      }
    }),
  );

const reportStatus = async ({ jobs, out, plans }) => {
  const states = [];
  await pool(plans, jobs, async (plan) => {
    const opened = await readResult(out, 'open', plan);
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
};

// The open or local-merge step for a repo whose verify passed, else nothing.
const shipVerified = async (plan, { goal, out, root, urgent }) => {
  const outcome = await readResult(out, 'verify', plan);
  // A result saved before lint was required may say ready without it.
  const unchecked = outcome.locks?.some((lock) =>
    unlinted(lock.after, lock.specs),
  );
  if (!outcome.ready || unchecked) {
    return null;
  }
  return outcome.local
    ? mergeLocal(root, outcome, goal)
    : openRepo({ goal, out, outcome, urgent });
};

// Only what `open` left with a merge command; anything queued merges by itself.
const mergeOpened = async (plan, { goal, out }) => {
  const opened = await readResult(out, 'open', plan);
  if (!opened.mergeCommand) {
    return null;
  }
  const verified = await readJson(resultFile(out, 'verify', plan));
  const tree = path.join(out, 'wt', slug(plan.repo));
  return mergeRepo({ branch: goal.branch, opened, tree, verified });
};

const PHASES = {
  merge: mergeOpened,
  open: shipVerified,
  verify: (plan, context) => verifyRepo({ ...context, plan }),
};

// The verdict on a result that did not pass, and why.
const refusal = (result) => {
  const { held, mergeCommand, note, pr, unverified = [] } = result;
  if (held) {
    const status = held.length === 0 ? 'UNVERIFIED' : 'HELD';
    return [status, [...held, ...unverified].join('; ')];
  }
  const why = mergeCommand
    ? `PR ${pr} waits for the merge phase`
    : note?.trimEnd().split('\n').at(-1);
  return ['HELD', why];
};

const summaryLine = (plan, result) => {
  const [status, why] =
    result.ready || result.queued ? ['ok  ', ''] : refusal(result);
  const line = `${status} ${plan.repo} ${why}`.trimEnd();
  const notes = [lockNotes(result.locks, 'rose', risenRules)];
  return [line, ...notes].filter(Boolean).join(' ');
};

const runPhase = async (plan, context) => {
  const { out, phase } = context;
  const file = resultFile(out, phase, plan);
  const saved = await readResult(out, phase, plan);
  if (existsSync(file) && settled(phase, saved)) {
    return;
  }
  const redo = phase === 'verify' && saved.stale;
  let result;
  try {
    result = await PHASES[phase](plan, { ...context, redo });
  } catch (error) {
    result = {
      held: [(error.stderr || error.message).trim().slice(-600)],
      repo: plan.repo,
      // A redo that broke is still a redo next time.
      stale: redo,
    };
  }
  if (result === null) {
    return;
  }
  if (result.stale && phase !== 'verify') {
    await expire(out, plan);
  }
  await writeFile(file, JSON.stringify(result, null, 2));
  console.log(summaryLine(plan, result));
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
  if (!['merge', 'open', 'status', 'verify'].includes(phase) || !values.plan) {
    throw new Error(
      'usage: audit-ship.mjs verify|open|merge|status --plan DIR',
    );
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
  await mkdir(path.join(out, 'results'), { recursive: true });
  const urgent = values.urgent?.split(',') ?? [];

  if (phase === 'status') {
    await reportStatus({ jobs, out, plans });
    return;
  }
  const { root } = values;
  const context = { goal, out, phase, recipes, root, urgent };
  await pool(plans, jobs, (plan) => runPhase(plan, context));
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
