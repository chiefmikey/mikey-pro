#!/usr/bin/env node
// Turns a pickup-sweep report into a plan audit-ship can run: each lockfile
// below the target gets a recipe that removes its mikey-pro packages and
// installs them again at that release. Run the sweep with --min X.Y.Z so
// "behind" means below it. Nothing in any repo is touched.
// Exit 1: something behind has no recipe. 2: bad arguments or no report.
//
//   node scripts/pickup-plan.mjs --report FILE --to X.Y.Z --out DIR
//                                [--root DIR] [--skip NAME,NAME]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import semver from 'semver';

import { git, pool } from './audit-sweep.mjs';
import { compare } from './pickup-sweep.mjs';

const SAVE_FLAGS = { dependencies: '--save-prod', devDependencies: '-D' };
// npm uninstall would drop these too, and the recipe would not put them back.
const OTHER_SECTIONS = ['optionalDependencies', 'peerDependencies'];
// Required peers of the release: an older major cannot sit next to it.
const PEERS = { eslint: 10, stylelint: 17 };
const USAGE =
  'usage: pickup-plan.mjs --report FILE --to X.Y.Z --out DIR [--root DIR] [--skip NAME,NAME]';

const isMikeyPro = (name) =>
  name === 'mikey-pro' || name.startsWith('@mikey-pro/');

// `*`, `latest`, `workspace:`, `file:` and URLs do not say which version.
const readable = (range) => ![null, '*'].includes(semver.validRange(range));

// A git URL can carry a token, which must not be printed.
const redact = (range) => String(range).replace(/\/\/[^/@]*@/u, '//');

// One manifest's part of a recipe; null when it declares no mikey-pro.
const planManifest = ({ manifest, workspace }, version) => {
  const where = workspace ? `${workspace}/package.json` : 'package.json';
  const other = OTHER_SECTIONS.find((section) =>
    Object.keys(manifest[section] ?? {}).some(isMikeyPro),
  );
  if (other) {
    return { skip: `${where} declares mikey-pro in ${other}, move it by hand` };
  }
  const sections = Object.keys(SAVE_FLAGS);
  const declared = sections.flatMap((section) =>
    Object.entries(manifest[section] ?? {})
      .filter(([name]) => isMikeyPro(name))
      .map(([name, range]) => ({ name, range, section })),
  );
  if (declared.length === 0) {
    return null;
  }
  const unread = declared.find(({ range }) => !readable(range));
  if (unread) {
    return {
      skip: `${where}: ${unread.name}@${redact(unread.range)} is not a version range`,
    };
  }
  const flags = workspace ? ['-w', workspace] : [];
  const installs = sections.flatMap((section) => {
    const own = declared
      .filter((entry) => entry.section === section)
      .map(({ name }) => `${name}@${version}`);
    const lifted = Object.entries(PEERS).flatMap(([name, major]) => {
      const range = manifest[section]?.[name];
      return readable(range) && semver.minVersion(range).major < major
        ? [`${name}@^${major}`]
        : [];
    });
    const specs = [...own, ...lifted];
    if (specs.length === 0) {
      return [];
    }
    const command = ['install', SAVE_FLAGS[section], ...specs, ...flags];
    return { command, peersOnly: own.length === 0, specs };
  });
  // A lifted peer in the other section goes first: the release cannot install
  // while the old major is still declared.
  installs.sort((a, b) => Number(b.peersOnly) - Number(a.peersOnly));
  const names = new Set(declared.map(({ name }) => name));
  return { installs, uninstall: ['uninstall', ...names, ...flags] };
};

/**
 * The npm argument lists that move one lockfile to `version`, or why there are
 * none. `manifests` is [{ manifest, workspace }], the root ('') first.
 */
export const buildRecipe = (manifests, version) => {
  const parts = manifests
    .map((entry) => planManifest(entry, version))
    .filter(Boolean);
  const stopped = parts.find((part) => part.skip);
  if (stopped) {
    return { skip: stopped.skip };
  }
  if (parts.length === 0) {
    return { skip: 'only transitive' };
  }
  const installs = parts.flatMap((part) => part.installs);
  return {
    // Every uninstall first: a half-moved tree has peer conflicts.
    commands: [
      ...parts.map((part) => part.uninstall),
      ...installs.map((install) => install.command),
    ],
    specs: [...new Set(installs.flatMap((install) => install.specs))],
  };
};

/** plan.json and recipes.json, from lockfiles whose manifests are read. */
export const buildPlan = (lockfiles, version) => {
  const repos = new Map();
  const recipes = {};
  const skipped = [];
  for (const { error, lockfile, manifests, repo } of lockfiles) {
    const { commands, skip, specs } = error
      ? { skip: error }
      : buildRecipe(manifests, version);
    if (skip) {
      skipped.push({ lockfile, reason: skip, repo });
    } else {
      repos.set(repo, [
        ...(repos.get(repo) ?? []),
        { lockfile, specs, tier: 'recipe' },
      ]);
      recipes[`${repo}/${lockfile}`] = commands;
    }
  }
  const plan = [...repos].map(([repo, locks]) => ({ lockfiles: locks, repo }));
  return { plan, recipes, skipped };
};

const isBehind = (result) =>
  ['behind', 'defective'].includes(result.verdict?.status);

/** Each lockfile of a behind repo that locks anything below `version`. */
export const outdated = (report, version) =>
  report.filter(isBehind).flatMap(({ reference, repo, versions }) => {
    const old = versions.filter((found) => compare(found.version, version) < 0);
    return [...new Set(old.map((found) => found.lockfile))].map((lockfile) => ({
      lockfile,
      reference,
      repo,
    }));
  });

/** The manifest next to the lockfile, then each workspace's, at `reference`. */
export const readManifests = async (repo, reference, lockfile) => {
  const directory = path.posix.dirname(lockfile);
  const show = async (file) =>
    JSON.parse(
      await git(
        repo,
        'show',
        '--no-textconv',
        `${reference}:${path.posix.join(directory, file)}`,
      ),
    );
  const { packages = {} } = await show(path.posix.basename(lockfile));
  // A key outside node_modules is a workspace directory. One above the
  // lockfile is a linked folder, never a workspace.
  const workspaces = Object.keys(packages).filter(
    (key) =>
      key !== '' &&
      !key.startsWith('../') &&
      !key.split('/').includes('node_modules'),
  );
  return Promise.all(
    ['', ...workspaces].map(async (workspace) => ({
      manifest: await show(path.posix.join(workspace, 'package.json')),
      workspace,
    })),
  );
};

export const parseOptions = (argv) => {
  const { values } = parseArgs({
    args: argv,
    options: {
      out: { type: 'string' },
      report: { type: 'string' },
      root: {
        default: path.join(os.homedir(), 'Nextcloud/mikmac/dev'),
        type: 'string',
      },
      skip: { default: '', type: 'string' },
      to: { type: 'string' },
    },
  });
  const { out, report, root, skip, to } = values;
  if (!out || !report || !to) {
    throw new Error(USAGE);
  }
  if (!/^\d+\.\d+\.\d+$/u.test(to)) {
    throw new Error(`not a version (X.Y.Z): ${to}`);
  }
  return {
    out: path.resolve(out),
    report,
    root: path.resolve(root),
    skip: skip.split(',').filter(Boolean),
    to,
  };
};

const main = async () => {
  const argv = process.argv.slice(2);
  if (argv.includes('-h') || argv.includes('--help')) {
    console.log(USAGE);
    return;
  }
  const { out, report, root, skip, to } = parseOptions(argv);
  const results = JSON.parse(await readFile(report, 'utf8'));
  if (!Array.isArray(results)) {
    throw new TypeError(`not a pickup-sweep report: ${report}`);
  }
  const wanted = results.filter((result) => !skip.includes(result.repo));
  const lockfiles = await pool(outdated(wanted, to), 8, async (lock) => {
    try {
      const repo = path.join(root, lock.repo);
      const manifests = await readManifests(
        repo,
        lock.reference,
        lock.lockfile,
      );
      return { ...lock, manifests };
    } catch (error) {
      const why = (error.stderr || error.message).trim().split('\n')[0];
      return { ...lock, error: why };
    }
  });
  const { plan, recipes, skipped } = buildPlan(lockfiles, to);
  // A lockfile the sweep could not read may be behind as well.
  const unread = wanted.filter(isBehind).flatMap(({ errors, repo }) =>
    errors.map((error) => ({
      reason: `unread by the sweep: ${error}`,
      repo,
    })),
  );

  await mkdir(out, { recursive: true });
  const write = (file, data) =>
    writeFile(path.join(out, file), JSON.stringify(data, null, 2));
  await write('plan.json', plan);
  await write('recipes.json', recipes);
  await write('goal.json', { kind: 'pickup', version: to });

  for (const { lockfiles: locks, repo } of plan) {
    console.log(
      `PLAN ${repo}: ${locks.map((lock) => lock.lockfile).join(', ')}`,
    );
  }
  const left = [...skipped, ...unread];
  for (const { lockfile, reason, repo } of left) {
    const where = lockfile ? `${repo}/${lockfile}` : repo;
    console.log(`SKIP ${where}: ${reason}`);
  }
  console.log(`${plan.length} repos planned, ${left.length} skipped`);
  // eslint-disable-next-line require-atomic-updates -- nothing else writes the exit code while main runs
  process.exitCode = left.length > 0 ? 1 : 0;
};

if (process.argv[1] === import.meta.filename) {
  try {
    await main();
  } catch (error) {
    // An uncaught error would exit 1, which means "something was left out".
    console.error(`pickup-plan: ${error.message}`);
    process.exitCode = 2;
  }
}
