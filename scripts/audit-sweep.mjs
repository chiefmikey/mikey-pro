#!/usr/bin/env node
// Audits the package-lock.json files on every repo's default branch (not the
// working tree) and reports advisories at or above a severity, with the declared
// dependencies each one arrives through. Exit 0: none. 1: found. 2: something
// unaudited.
//
//   node scripts/audit-sweep.mjs [--root DIR] [--severity critical|high]
//                                [--json FILE] [--only NAME,NAME] [--no-fetch]
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);
const RANKS = ['info', 'low', 'moderate', 'high', 'critical'];
const MAX_BUFFER = 256 * 1024 * 1024;
// A checkout's own config must not be able to start a program during a read.
const GIT_SAFE = [
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.hooksPath=/dev/null',
];

export const git = async (repo, ...arguments_) => {
  const { stdout } = await run(
    'git',
    [...GIT_SAFE, '-C', repo, ...arguments_],
    {
      maxBuffer: MAX_BUFFER,
      timeout: 60_000,
    },
  );
  return stdout;
};

/** Git repositories at most `depth` levels below `root`. */
export const findRepos = async (root, depth = 3) => {
  const found = [];
  const walk = async (directory, level) => {
    if (existsSync(path.join(directory, '.git'))) {
      found.push(directory);
    }
    if (level >= depth) {
      return;
    }
    const entries = await readdir(directory, { withFileTypes: true });
    const children = entries.filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith('.') &&
        entry.name !== 'node_modules',
    );
    await Promise.all(
      children.map((entry) =>
        walk(path.join(directory, entry.name), level + 1),
      ),
    );
  };
  await walk(root, 0);
  return found.toSorted((a, b) => a.localeCompare(b));
};

// `origin` first. A repo whose origin is gone is read from another remote, not
// from whatever old copy is left locally.
export const fetchRemote = async (repo) => {
  const listed = await git(repo, 'remote');
  const names = listed
    .split('\n')
    .filter(Boolean)
    .toSorted((a, b) => Number(b === 'origin') - Number(a === 'origin'));
  for (const remote of names) {
    try {
      await git(repo, 'fetch', '--quiet', remote);
      return { remote };
    } catch {
      // try the next remote
    }
  }
  return { remote: 'origin', stale: names.length > 0 };
};

export const defaultReference = async (repo, remote) => {
  for (const branch of ['HEAD', 'main', 'master']) {
    const reference = `${remote}/${branch}`;
    try {
      await git(repo, 'rev-parse', '--verify', '--quiet', reference);
      return reference;
    } catch {
      // try the next candidate
    }
  }
  return 'HEAD';
};

const lockedVersions = (lock, nodes) => [
  ...new Set(
    nodes.map((node) => lock.packages?.[node]?.version).filter(Boolean),
  ),
];

// Where npm would resolve `name` when required from the lockfile entry `from`.
const resolveLocked = (packages, from, name) => {
  let directory = from;
  for (;;) {
    const prefix = directory ? `${directory}/` : '';
    const candidate = `${prefix}node_modules/${name}`;
    const entry = packages[candidate];
    if (entry) {
      return entry.link ? entry.resolved : candidate;
    }
    if (!directory) {
      return null;
    }
    const cut = directory.lastIndexOf('/node_modules/');
    directory = cut === -1 ? '' : directory.slice(0, cut);
  }
};

// Who requires each lockfile entry, and whether that is the root or a workspace.
const dependentsOf = (packages) => {
  const dependents = new Map();
  for (const [from, entry] of Object.entries(packages)) {
    const own = !from.includes('node_modules/');
    const needs = {
      ...(own && entry.devDependencies),
      ...entry.dependencies,
      ...entry.optionalDependencies,
      ...entry.peerDependencies,
    };
    for (const name of Object.keys(needs)) {
      const to = resolveLocked(packages, from, name);
      if (to !== null) {
        dependents.set(to, [
          ...(dependents.get(to) ?? []),
          { from, name, own },
        ]);
      }
    }
  }
  return dependents;
};

// The dependencies the root and workspaces declare that pull in `nodes`. Read
// from the lockfile: npm's own `effects` edges stop short on nested copies.
const directDependencies = (lock, nodes) => {
  const dependents = dependentsOf(lock.packages ?? {});
  const seen = new Set();
  const direct = new Set();
  const queue = [...nodes];
  while (queue.length > 0) {
    const node = queue.pop();
    const fresh = !seen.has(node);
    seen.add(node);
    for (const { from, name, own } of (fresh && dependents.get(node)) || []) {
      if (own) {
        direct.add(name);
      } else {
        queue.push(from);
      }
    }
  }
  return [...direct].toSorted((a, b) => a.localeCompare(b));
};

/** The advisories themselves (not every package that inherits one). */
export const summarizeAudit = (report, lock, severity = 'critical') => {
  if (!report?.vulnerabilities) {
    throw new Error(
      report?.error?.summary || report?.message || 'npm audit gave no result',
    );
  }
  const floor = RANKS.indexOf(severity);
  const { vulnerabilities } = report;
  return Object.values(vulnerabilities).flatMap((entry) => {
    const advisories = entry.via.filter(
      (via) => typeof via === 'object' && RANKS.indexOf(via.severity) >= floor,
    );
    if (advisories.length === 0) {
      return [];
    }
    return {
      direct: directDependencies(lock, entry.nodes),
      fix: entry.fixAvailable,
      name: entry.name,
      severity: entry.severity,
      urls: [...new Set(advisories.map((advisory) => advisory.url))],
      versions: lockedVersions(lock, entry.nodes),
    };
  });
};

// Node's own message is only "Command failed: npm audit ...", which names no cause.
export const auditFailure = ({ killed, stderr = '' }) => {
  if (killed) {
    return 'npm audit timed out';
  }
  const lines = stderr.split('\n').filter((line) => line.trim() !== '');
  const cause =
    lines.find((line) => /^npm (?:error|ERR!)/u.test(line)) ?? lines.at(-1);
  return `npm audit failed: ${cause ?? 'no output'}`;
};

export const npmAudit = async (directory) => {
  try {
    const { stdout } = await run(
      'npm',
      ['audit', '--json', '--package-lock-only'],
      { cwd: directory, maxBuffer: MAX_BUFFER, timeout: 120_000 },
    );
    return JSON.parse(stdout);
  } catch (error) {
    // npm exits 1 when it finds anything; the report is still on stdout.
    if (error.stdout) {
      return JSON.parse(error.stdout);
    }
    throw new Error(auditFailure(error), { cause: error });
  }
};

const auditLockfile = async ({ reference, repo }, lockPath, options) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'audit-sweep-'));
  try {
    const manifestPath = path.posix.join(
      path.posix.dirname(lockPath),
      'package.json',
    );
    const lock = await git(
      repo,
      'show',
      '--no-textconv',
      `${reference}:${lockPath}`,
    );
    // A lockfile committed without its manifest still lists the root's deps.
    const manifest = await git(
      repo,
      'show',
      '--no-textconv',
      `${reference}:${manifestPath}`,
    ).catch(() => JSON.stringify(JSON.parse(lock).packages?.[''] ?? {}));
    await writeFile(path.join(directory, 'package.json'), manifest);
    await writeFile(path.join(directory, 'package-lock.json'), lock);
    const findings = summarizeAudit(
      await options.audit(directory),
      JSON.parse(lock),
      options.severity,
    );
    return { findings, lockfile: lockPath };
  } catch (error) {
    return { error: error.message.split('\n')[0], lockfile: lockPath };
  } finally {
    await rm(directory, { force: true, recursive: true });
  }
};

export const listLockfiles = async (repo, reference) => {
  const tree = await git(repo, 'ls-tree', '-r', '--name-only', reference);
  return tree
    .split('\n')
    .filter(
      (file) =>
        path.posix.basename(file) === 'package-lock.json' &&
        !file.split('/').includes('node_modules'),
    );
};

export const auditRepo = async (repo, options) => {
  const result = { lockfiles: [], repo };
  try {
    const { remote, stale } = options.fetch
      ? await fetchRemote(repo)
      : { remote: 'origin' };
    if (stale) {
      result.stale = true;
    }
    const reference = await defaultReference(repo, remote);
    if (
      reference === 'HEAD' &&
      !(await git(repo, 'rev-list', '-n', '1', '--all'))
    ) {
      return result;
    }
    result.reference = reference;
    const locks = await listLockfiles(repo, reference);
    for (const lockPath of locks) {
      result.lockfiles.push(
        await auditLockfile({ reference, repo }, lockPath, options),
      );
    }
  } catch (error) {
    result.error = error.message.split('\n')[0];
  }
  return result;
};

export const pool = async (items, size, task) => {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await task(items[index]);
      }
    }),
  );
  return results;
};

export const sweep = async ({
  audit = npmAudit,
  fetch = true,
  only,
  root,
  severity = 'critical',
}) => {
  if (!RANKS.includes(severity)) {
    throw new Error(`unknown severity: ${severity}`);
  }
  let repos = await findRepos(root);
  if (only) {
    repos = repos.filter((repo) => only.includes(path.relative(root, repo)));
  }
  const results = await pool(repos, 8, (repo) =>
    auditRepo(repo, { audit, fetch, severity }),
  );
  return results
    .filter((result) => result.error || result.lockfiles.length > 0)
    .map((result) => ({ ...result, repo: path.relative(root, result.repo) }));
};

export const exitCode = (results) => {
  const locks = results.flatMap((result) => result.lockfiles);
  if (locks.some((lock) => lock.findings?.length > 0)) {
    return 1;
  }
  const unaudited =
    results.length === 0 ||
    results.some((result) => result.error) ||
    locks.some((lock) => lock.error);
  return unaudited ? 2 : 0;
};

const lockfileLines = (repo, { error, findings, lockfile }) => {
  const where = `${repo}/${lockfile}`;
  if (error) {
    return [`UNAUDITED ${where}: ${error}`];
  }
  return findings.map(
    (finding) =>
      `${where}: ${finding.name}@${finding.versions.join(',')} via ${finding.direct.join(',')}`,
  );
};

export const format = (results) => {
  const lines = [];
  let audited = 0;
  for (const result of results) {
    if (result.error) {
      lines.push(`UNAUDITED ${result.repo}: ${result.error}`);
    }
    if (result.stale) {
      lines.push(`STALE ${result.repo}: no remote answered, read a local copy`);
    }
    for (const lock of result.lockfiles) {
      audited += lock.error ? 0 : 1;
      lines.push(...lockfileLines(result.repo, lock));
    }
  }
  lines.push(`${audited} lockfiles audited in ${results.length} repos`);
  return lines.join('\n');
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      json: { type: 'string' },
      'no-fetch': { type: 'boolean' },
      only: { type: 'string' },
      root: {
        default: path.join(os.homedir(), 'Nextcloud/mikmac/dev'),
        type: 'string',
      },
      severity: { default: 'critical', type: 'string' },
    },
  });
  const results = await sweep({
    fetch: !values['no-fetch'],
    only: values.only?.split(','),
    root: path.resolve(values.root),
    severity: values.severity,
  });
  if (values.json) {
    await writeFile(values.json, JSON.stringify(results, null, 2));
  }
  console.log(format(results));
  process.exitCode = exitCode(results);
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
