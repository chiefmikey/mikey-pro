#!/usr/bin/env node
// Reports which repos still lock an old mikey-pro on their default branch (not
// the working tree), or an ESLint below 10 beside it. Exit 1: a defective
// version, an old ESLint, or a mikey-pro behind on or after the deadline.
// 2: something unread, nothing read, or bad arguments. Otherwise 0.
//
//   node scripts/pickup-sweep.mjs [--root DIR] [--min X.Y.Z]
//                                 [--defective X.Y.Z,...] [--deadline YYYY-MM-DD]
//                                 [--ignore NAME,NAME] [--no-fetch] [--json FILE]
import { existsSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import {
  defaultReference,
  fetchRemote,
  findRepos,
  git,
  listLockfiles,
  pool,
} from './audit-sweep.mjs';

const MIN = '10.3.15';
const DEFECTIVE = ['10.3.12', '10.3.13'];
const PACKAGE = /(?:^|\/)node_modules\/(mikey-pro|@mikey-pro\/[^/]+)$/u;
// Our packages that run on ESLint, as opposed to prettier, stylelint and ruff
const lintsWithUs = (name) =>
  name === 'mikey-pro' || name.startsWith('@mikey-pro/eslint-config');
const ESLINT_MAJOR = 10;
const VERSION = /^(\d+)\.(\d+)\.(\d+)(?=$|[+-])/u;

const parseVersion = (version) => {
  const match = VERSION.exec(version);
  if (!match) {
    throw new Error(`not a version: ${version}`);
  }
  return match.slice(1).map(Number);
};

/** Major, minor, patch only: a prerelease suffix does not count. */
export const compare = (a, b) => {
  const right = parseVersion(b);
  const differences = parseVersion(a).map((part, index) => part - right[index]);
  return Math.sign(differences.find(Boolean) ?? 0);
};

/** Every locked mikey-pro package in the text of one package-lock.json. */
export const lockedVersions = (text) => {
  const lock = JSON.parse(text);
  // A version 1 lockfile has no `packages`; finding nothing there proves nothing.
  if (!lock.packages && /"(?:mikey-pro"|@mikey-pro\/)/u.test(text)) {
    throw new Error('lockfile has no "packages" section');
  }
  return Object.entries(lock.packages ?? {}).flatMap(([key, entry]) => {
    const name = PACKAGE.exec(key)?.[1];
    if (!name || !entry.version) {
      return [];
    }
    parseVersion(entry.version);
    return { name, version: entry.version };
  });
};

// A key outside node_modules is a workspace directory. One above the lockfile is
// a linked folder, never a workspace.
export const workspacesOf = ({ packages = {} }) =>
  Object.keys(packages).filter(
    (key) =>
      key !== '' &&
      !key.startsWith('../') &&
      !key.split('/').includes('node_modules'),
  );

// The directories (`''` or ending in `/`) whose ESLint lints with our rules:
// the root and workspaces that declare one of our ESLint packages. When none
// declares one, it is wherever the package was installed for.
const eslintUsers = (packages) => {
  const declaring = Object.entries(packages).flatMap(([key, entry]) => {
    const names = Object.keys({
      ...entry.dependencies,
      ...entry.devDependencies,
    });
    return !key.split('/').includes('node_modules') &&
      names.some((name) => lintsWithUs(name))
      ? [key && `${key}/`]
      : [];
  });
  if (declaring.length > 0) {
    return declaring;
  }
  return Object.keys(packages)
    .filter((key) => lintsWithUs(PACKAGE.exec(key)?.[1] ?? ''))
    .map((key) => key.slice(0, key.indexOf('node_modules/')));
};

// The nearest node_modules/eslint at or above a directory, as Node finds it. A
// copy nested under one of our packages is not what the project runs.
const eslintFrom = (packages, directory) => {
  const parts = directory.split('/').filter(Boolean);
  const candidates = Array.from({ length: parts.length + 1 }, (_, index) =>
    [...parts.slice(0, parts.length - index), 'node_modules/eslint'].join('/'),
  );
  return candidates.find((key) => packages[key]);
};

/** Each ESLint below 10 that one of our packages is used with in a lockfile. */
export const oldEslint = (text) => {
  const { packages = {} } = JSON.parse(text);
  const keys = eslintUsers(packages).map((directory) =>
    eslintFrom(packages, directory),
  );
  return [...new Set(keys)].flatMap((key) => {
    const version = packages[key]?.version;
    return version && parseVersion(version)[0] < ESLINT_MAJOR
      ? [{ path: key, version }]
      : [];
  });
};

/** The verdict for a repo and the lowest version that earns it. */
export const classify = (versions, { defective = DEFECTIVE, min = MIN }) => {
  const sorted = versions.toSorted((a, b) => compare(a.version, b.version));
  const bad = sorted.find((found) =>
    defective.some((version) => compare(found.version, version) === 0),
  );
  if (bad) {
    return { ...bad, status: 'defective' };
  }
  const [lowest] = sorted;
  if (!lowest) {
    return null;
  }
  return {
    ...lowest,
    status: compare(lowest.version, min) < 0 ? 'behind' : 'current',
  };
};

// `host:path` once any `user@` is gone; a one-letter host would be a drive.
const SCP = /^([^/:]{2,}):([^/].*)$/u;

/** One key for every spelling of a remote URL. */
export const normalizeUrl = (url) => {
  const trimmed = url
    .trim()
    .replace(/\/+$/u, '')
    .replace(/\.git$/u, '');
  if (trimmed.includes('://')) {
    const { hostname, pathname } = new URL(trimmed);
    return hostname ? `${hostname}${pathname}`.toLowerCase() : pathname;
  }
  const scp = SCP.exec(trimmed.replace(/^[^/@:]+@/u, ''));
  return scp ? `${scp[1]}/${scp[2]}`.toLowerCase() : trimmed;
};

// Without an origin, linked worktrees still share one git directory.
const identify = async (repo) => {
  try {
    const url = await git(repo, 'remote', 'get-url', 'origin');
    return normalizeUrl(url);
  } catch {
    try {
      const common = await git(repo, 'rev-parse', '--git-common-dir');
      return path.resolve(repo, common.trim());
    } catch {
      return repo;
    }
  }
};

const isSelf = (key, repo) =>
  path.basename(key) === 'mikey-pro' ||
  (path.basename(key) === '.git' && path.basename(repo) === 'mikey-pro');

// Null when there is nothing committed to read. Never falls back to the local
// branch of a repo that has a remote: that is the stale answer this replaces.
const branchToRead = async (repo, remote, stale) => {
  const reference = await defaultReference(repo, remote);
  if (reference !== 'HEAD') {
    return reference;
  }
  if (!(await git(repo, 'rev-list', '-n', '1', '--all'))) {
    return null;
  }
  if (!(await git(repo, 'remote'))) {
    return reference;
  }
  const fetched = await git(repo, 'for-each-ref', `refs/remotes/${remote}`);
  const emptyRemote =
    !fetched && !stale && !(await git(repo, 'ls-remote', remote));
  if (emptyRemote) {
    return null;
  }
  throw new Error(`no default branch found on ${remote}`);
};

// The key is only there when something was found
const addOldEslint = (result, text, lockfile) => {
  const old = oldEslint(text).map((found) => ({ ...found, lockfile }));
  if (old.length > 0) {
    result.oldEslint = [...(result.oldEslint ?? []), ...old];
  }
};

export const readRepo = async (repo, { fetch = true } = {}) => {
  const result = { errors: [], versions: [] };
  try {
    const { remote, stale } = fetch
      ? await fetchRemote(repo)
      : { remote: 'origin' };
    if (stale) {
      result.stale = true;
    }
    const reference = await branchToRead(repo, remote, stale);
    if (reference === null) {
      return result;
    }
    result.reference = reference;
    for (const lockfile of await listLockfiles(repo, reference)) {
      try {
        const text = await git(
          repo,
          'show',
          '--no-textconv',
          `${reference}:${lockfile}`,
        );
        result.versions.push(
          ...lockedVersions(text).map((found) => ({ ...found, lockfile })),
        );
        addOldEslint(result, text, lockfile);
      } catch (error) {
        result.errors.push(`${lockfile}: ${error.message.split('\n')[0]}`);
      }
    }
  } catch (error) {
    result.errors.push(error.message.split('\n')[0]);
  }
  return result;
};

// The first checkout that read cleanly from a remote speaks for all of them.
const readGroup = async (checkouts, options) => {
  let best;
  for (const repo of checkouts) {
    const result = await readRepo(repo, options);
    if (!result.stale && result.errors.length === 0) {
      return result;
    }
    if (!best || result.errors.length < best.errors.length) {
      best = result;
    }
  }
  return best;
};

// Main checkouts before linked worktrees, then the shortest path.
const isLinked = (repo) =>
  existsSync(path.join(repo, '.git')) &&
  !statSync(path.join(repo, '.git')).isDirectory();

const preferred = (a, b) =>
  Number(isLinked(a)) - Number(isLinked(b)) ||
  a.length - b.length ||
  a.localeCompare(b);

export const sweep = async ({
  defective = DEFECTIVE,
  fetch = true,
  ignore = [],
  min = MIN,
  root,
}) => {
  const groups = new Map();
  const repos = await findRepos(root);
  const keys = await pool(repos, 8, identify);
  for (const [index, repo] of repos.entries()) {
    const key = keys[index];
    if (!isSelf(key, repo)) {
      groups.set(key, [...(groups.get(key) ?? []), repo]);
    }
  }
  const name = (repo) => path.relative(root, repo) || path.basename(repo);
  const results = await pool([...groups.values()], 8, async (checkouts) => {
    const ordered = checkouts.toSorted(preferred);
    const repo = name(ordered[0]);
    const ignored = checkouts.some(
      (checkout) =>
        ignore.includes(name(checkout)) ||
        ignore.includes(path.basename(checkout)),
    );
    if (ignored) {
      return { errors: [], ignored, repo, versions: [] };
    }
    const result = await readGroup(ordered, { fetch });
    return {
      ...result,
      repo,
      verdict: classify(result.versions, { defective, min }),
    };
  });
  return results.toSorted((a, b) => a.repo.localeCompare(b.repo));
};

const count = (results, status) =>
  results.filter((result) => result.verdict?.status === status).length;

const countOldEslint = (results) =>
  results.filter((result) => result.oldEslint).length;

export const exitCode = (results, { deadline, today } = {}) => {
  const overdue = Boolean(deadline) && today >= deadline;
  if (
    count(results, 'defective') > 0 ||
    countOldEslint(results) > 0 ||
    (overdue && count(results, 'behind') > 0)
  ) {
    return 1;
  }
  const read = results.filter(
    (result) => !result.ignored && result.errors.length === 0,
  );
  const unread = results.some((result) => result.errors.length > 0);
  return unread || read.length === 0 ? 2 : 0;
};

// A workspace's own copy is named, so two in one lockfile stay apart
const oldEslintLines = ({ oldEslint: found = [], repo }) =>
  found.map(({ lockfile, path: key, version }) => {
    const where = key === 'node_modules/eslint' ? '' : ` at ${key}`;
    return `OLD-ESLINT ${repo}: eslint@${version} (${lockfile})${where}`;
  });

export const format = (results) => {
  const lines = [];
  for (const result of results) {
    const { errors, repo, stale, verdict } = result;
    for (const error of errors) {
      lines.push(`UNREAD ${repo}: ${error}`);
    }
    if (stale && (verdict || errors.length > 0)) {
      lines.push(`STALE ${repo}: no remote answered, read a local copy`);
    }
    if (verdict && verdict.status !== 'current') {
      const { lockfile, name, status, version } = verdict;
      lines.push(
        `${status.toUpperCase()} ${repo}: ${name}@${version} (${lockfile})`,
      );
    }
    lines.push(...oldEslintLines(result));
  }
  // A repo with an unreadable lockfile is never counted as current.
  const current = results.filter(
    ({ errors, verdict }) =>
      verdict?.status === 'current' && errors.length === 0,
  ).length;
  const unread = results.filter((result) => result.errors.length > 0).length;
  const ignored = results.filter((result) => result.ignored).length;
  lines.push(
    `${current} current, ${count(results, 'behind')} behind, ${count(results, 'defective')} defective, ${unread} unread, ${ignored} ignored, ${countOldEslint(results)} old-eslint`,
  );
  return lines.join('\n');
};

const isDate = (text) => {
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
};

const list = (text) => text.split(',').filter(Boolean);

export const parseOptions = (argv) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      deadline: { type: 'string' },
      defective: { default: DEFECTIVE.join(','), type: 'string' },
      ignore: { default: '', type: 'string' },
      json: { type: 'string' },
      min: { default: MIN, type: 'string' },
      'no-fetch': { type: 'boolean' },
      root: {
        default: path.join(os.homedir(), 'Nextcloud/mikmac/dev'),
        type: 'string',
      },
    },
  });
  const { deadline, ignore, json, min, root } = values;
  const defective = list(values.defective);
  for (const version of [min, ...defective]) {
    if (!/^\d+\.\d+\.\d+$/u.test(version)) {
      throw new Error(`not a version (X.Y.Z): ${version}`);
    }
  }
  const validDeadline =
    deadline === undefined ||
    (/^\d{4}-\d{2}-\d{2}$/u.test(deadline) && isDate(deadline));
  if (!validDeadline) {
    throw new Error(`not a date (YYYY-MM-DD): ${deadline}`);
  }
  return {
    deadline,
    defective,
    fetch: !values['no-fetch'],
    ignore: list(ignore),
    json,
    min,
    root: path.resolve(root),
  };
};

/** The local calendar date, as the deadline is written. */
export const localDate = (date = new Date()) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');

const main = async () => {
  const options = parseOptions(process.argv.slice(2));
  const results = await sweep(options);
  if (options.json) {
    await writeFile(options.json, JSON.stringify(results, null, 2));
  }
  console.log(format(results));
  // eslint-disable-next-line require-atomic-updates -- nothing else writes the exit code while main runs
  process.exitCode = exitCode(results, {
    deadline: options.deadline,
    today: localDate(),
  });
};

if (process.argv[1] === import.meta.filename) {
  try {
    await main();
  } catch (error) {
    // An uncaught error would exit 1, which means "found something".
    console.error(`pickup-sweep: ${error.message}`);
    process.exitCode = 2;
  }
}
