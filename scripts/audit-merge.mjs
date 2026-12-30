// The merge phase of audit-ship: the pull requests `cicd ready` could not queue
// (a repo with no CI, or one on GitHub). Merges only a branch that changes
// manifests and lockfiles, still at the commit that was verified, and only while
// the base's package files are the ones it was verified on.
import { attempt } from './audit-lint.mjs';
import { git } from './audit-sweep.mjs';

const MANIFEST = /(?:^|\/)package(?:-lock)?\.json$/u;

/**
 * Why the branch must be verified again, else null: `ref`, the base, changed
 * package files since `head` left it. Git can merge two lockfile changes without
 * a conflict and leave one that does not install.
 */
export const baseMoved = async (tree, ref, head = 'HEAD') => {
  const range = `${head}...${ref}`;
  const changed = await git(tree, 'diff', '--name-only', range);
  const files = changed.split('\n').filter((file) => MANIFEST.test(file));
  return files.length > 0
    ? `the base's package files moved since verify: ${files.join(', ')}; run verify again`
    : null;
};

// Why the branch is not the one that was verified, else null.
const branchProblem = async (tree, { base }, branch) => {
  const changed = await git(
    tree,
    'diff',
    '--name-only',
    `origin/${base}...HEAD`,
  );
  const other = changed
    .split('\n')
    .filter((file) => file && !MANIFEST.test(file));
  if (other.length > 0) {
    return `changes more than package files: ${other.join(', ')}`;
  }
  const head = await git(tree, 'rev-parse', 'HEAD');
  const pushed = await git(tree, 'ls-remote', 'origin', `refs/heads/${branch}`);
  return pushed.startsWith(head.trim())
    ? null
    : 'the pushed branch is not the verified commit';
};

// GitHub's own checks are the gate. A repo with workflows and no check yet has
// not been judged, so it is left alone.
const checksProblem = async (tree, { name, pr }, { ci }) => {
  const checks = await attempt(tree, [
    'gh',
    'pr',
    'checks',
    pr,
    '--repo',
    name,
  ]);
  if (checks.code === 0) {
    return null;
  }
  if (!checks.output.includes('no checks reported')) {
    return `checks are not green: ${checks.output.trim().split('\n')[0]}`;
  }
  return ci ? 'no check has reported yet' : null;
};

const commandFor = async (tree, { github, name, pr }) => {
  if (!github) {
    return ['gitea-api', '--repo', name, 'merge-pr', pr];
  }
  const head = await git(tree, 'rev-parse', 'HEAD');
  const squash = ['gh', 'pr', 'merge', pr, '--repo', name, '--squash'];
  return [...squash, '--match-head-commit', head.trim()];
};

// Without CI, the checks verify ran here are the only ones there are.
const gateProblem = async (tree, opened, verified) => {
  if (opened.github) {
    return checksProblem(tree, opened, verified);
  }
  return verified.ci
    ? 'has workflows that verify left to CI, and cicd ready would not queue it'
    : null;
};

export const mergeRepo = async ({ branch, opened, tree, verified }) => {
  const result = { name: opened.name, pr: opened.pr, repo: opened.repo };
  await git(tree, 'fetch', '--quiet', 'origin');
  const moved = await baseMoved(tree, `origin/${verified.base}`);
  if (moved) {
    return { ...result, held: [moved], stale: true };
  }
  const why =
    (await branchProblem(tree, verified, branch)) ??
    (await gateProblem(tree, opened, verified));
  if (why) {
    return { ...result, held: [why] };
  }
  const merged = await attempt(tree, await commandFor(tree, opened));
  return merged.code === 0
    ? { ...result, queued: true }
    : { ...result, held: [merged.output.trim().slice(-300)] };
};

/** Opens the pull request on GitHub, or finds the one an earlier run opened. */
export const openGithubPull = async (
  tree,
  name,
  [base, branch, title, body],
) => {
  const flags = ['--repo', name, '--head', branch];
  const text = ['--base', base, '--title', title, '--body', body];
  const created = await attempt(tree, [
    'gh',
    'pr',
    'create',
    ...flags,
    ...text,
  ]);
  const number = /\/pull\/(?<number>\d+)/u.exec(created.output)?.groups.number;
  if (number) {
    return { number };
  }
  const list = ['gh', 'pr', 'list', ...flags, '--json', 'number'];
  const listed = await attempt(tree, list);
  const found = listed.code === 0 ? JSON.parse(listed.stdout)[0] : undefined;
  return found
    ? { number: String(found.number) }
    : { error: created.output.slice(-300) };
};
