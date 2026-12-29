#!/usr/bin/env node
// Plans the smallest change that clears a lockfile's critical advisories, in a
// scratch copy of the repo's default branch. Nothing in the repo is touched.
// Ladder, stopping at the first step that clears: refresh the flagged packages,
// refresh the direct dependencies that pull them, then raise those ranges.
//
//   node scripts/audit-fix.mjs --report sweep.json --out DIR [--only NAME,NAME]
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseArgs, promisify } from 'node:util';

import { git, npmAudit, pool, summarizeAudit } from './audit-sweep.mjs';

const run = promisify(execFile);
const SECTIONS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
];
const SAVE_FLAGS = {
  dependencies: '--save-prod',
  devDependencies: '--save-dev',
  optionalDependencies: '--save-optional',
  peerDependencies: '--save-peer',
};
const FLAGS = [
  '--package-lock-only',
  '--package-lock=true',
  '--ignore-scripts',
  '--no-audit',
  '--no-fund',
];

export const npm = async (cwd, ...arguments_) => {
  const { stdout } = await run('npm', [...arguments_, ...FLAGS], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 300_000,
  });
  return stdout;
};

// An in-range refresh is best effort: npm sometimes exits 1 without a reason.
// The audit that follows decides whether the next step is needed.
const refresh = async (cwd, packages) => {
  try {
    await npm(cwd, 'update', ...packages);
  } catch {
    // the next audit still shows the advisory
  }
};

const readJson = async (file) => JSON.parse(await readFile(file, 'utf8'));

const declared = (manifest) =>
  Object.assign({}, ...SECTIONS.map((section) => manifest[section]));

const triple = (range) =>
  // eslint-disable-next-line security/detect-unsafe-regex -- bounded, and each repeat starts at a literal dot
  /\d+(?:\.\d+){0,2}/u
    .exec(range ?? '')?.[0]
    .split('.')
    .map(Number) ?? [];

/** `version` sits below the floor of `range`; a range with no number has none. */
const older = (version, range) => {
  const floor = triple(range);
  const found = triple(version);
  const index = floor.findIndex((part, at) => part !== (found[at] ?? 0));
  return index !== -1 && (found[index] ?? 0) < floor[index];
};

const isMikeyPro = (name) =>
  name === 'mikey-pro' || name.startsWith('@mikey-pro/');

/**
 * The `name@version` specs that move `direct` dependencies off an advisory,
 * plus the packages that must move with them. Never lowers one: npm offers an
 * older major as a "fix" when only a prerelease line is in use.
 */
export const upgradeSpecs = (manifest, direct, { fixes, latest }) => {
  const have = declared(manifest);
  const targets = new Map();
  for (const name of direct) {
    const fix = fixes.find((candidate) => candidate?.name === name);
    const version = [fix?.version, latest(name)].find(
      (candidate) => candidate && !older(candidate, have[name]),
    );
    if (version) {
      targets.set(name, version);
    }
  }
  // These families release under one version number and must move together.
  const together = (member) => {
    const version = [...targets].find(([name]) => member(name))?.[1];
    if (version) {
      for (const name of Object.keys(have).filter(member)) {
        targets.set(name, version);
      }
    }
  };
  together((name) => name === 'vitest' || name.startsWith('@vitest/'));
  together(isMikeyPro);
  // mikey-pro peers stylelint 17; a repo pinned to 16 cannot install it.
  if (
    [...targets.keys()].some(isMikeyPro) &&
    /^\D*16(?:\.|$)/u.test(have.stylelint ?? '')
  ) {
    targets.set('stylelint', '17');
  }
  return [...targets]
    .filter(([name, version]) => !older(version, have[name]))
    .map(([name, version]) => `${name}@^${version}`);
};

// What removes the mikey-pro packages the `install` commands name.
const removals = (commands) =>
  commands.flatMap((command) => {
    const at = command.indexOf('-w');
    const flags = at === -1 ? [] : command.slice(at, at + 2);
    const found = command
      .map((argument) => argument.slice(0, argument.lastIndexOf('@')))
      .filter(isMikeyPro);
    return command[0] === 'install' && found.length > 0
      ? [['uninstall', ...found, ...flags]]
      : [];
  });

/**
 * Runs a recipe over what is installed. Only when npm refuses the tree
 * (ERESOLVE) are the mikey-pro packages removed and the recipe run again:
 * removing them re-resolves everything beneath them.
 */
export const runRecipe = async (directory, commands) => {
  const runAll = async (list) => {
    for (const arguments_ of list) {
      await npm(directory, ...arguments_);
    }
  };
  try {
    await runAll(commands);
  } catch (error) {
    const remove = removals(commands);
    if (remove.length === 0 || !String(error.stderr).includes('ERESOLVE')) {
      throw error;
    }
    // Every removal first: a half-moved tree has peer conflicts.
    await runAll([...remove, ...commands]);
  }
};

export const critical = async (directory) =>
  summarizeAudit(
    await npmAudit(directory),
    await readJson(path.join(directory, 'package-lock.json')),
  );

const names = (findings, key) => [
  ...new Set(findings.flatMap((finding) => finding[key])),
];

const install = async (directory, manifest, specs) => {
  // A package listed twice (dev and peer) must come back in both places.
  const wanted = specs.flatMap((spec) => {
    const name = spec.slice(0, spec.lastIndexOf('@'));
    const listed = SECTIONS.filter((key) => manifest[key]?.[name]);
    const sections = listed.length > 0 ? listed : ['devDependencies'];
    return sections.map((section) => ({ name, section, spec }));
  });
  try {
    await npm(directory, 'install', ...specs);
  } catch {
    // A stale lockfile gives ERESOLVE on a plain install: remove, then add.
    await npm(directory, 'uninstall', ...wanted.map((entry) => entry.name));
    for (const section of SECTIONS) {
      const group = wanted
        .filter((entry) => entry.section === section)
        .map((entry) => entry.spec);
      if (group.length > 0) {
        await npm(directory, 'install', SAVE_FLAGS[section], ...group);
      }
    }
  }
};

export const climb = async (directory) => {
  const manifestPath = path.join(directory, 'package.json');
  let findings = await critical(directory);
  if (findings.length === 0) {
    return { findings, tier: 'clean' };
  }
  await refresh(
    directory,
    findings.map((finding) => finding.name),
  );
  findings = await critical(directory);
  if (findings.length === 0) {
    return { findings, tier: 'refresh' };
  }
  const direct = names(findings, 'direct');
  if (direct.length === 0) {
    return { findings, tier: 'stuck' };
  }
  await refresh(directory, direct);
  findings = await critical(directory);
  if (findings.length === 0) {
    return { findings, tier: 'refresh' };
  }
  const manifest = await readJson(manifestPath);
  const blockers = names(findings, 'direct');
  const latest = {};
  for (const name of blockers) {
    const { stdout } = await run('npm', ['view', name, 'version'], {
      cwd: directory,
    });
    latest[name] = stdout.trim();
  }
  const specs = upgradeSpecs(manifest, blockers, {
    fixes: findings.map((finding) => finding.fix),
    latest: (name) => latest[name],
  });
  await install(directory, manifest, specs);
  findings = await critical(directory);
  return {
    findings,
    specs,
    tier: findings.length === 0 ? 'upgrade' : 'stuck',
  };
};

/** Copy every manifest and lockfile (and .npmrc) of `reference` into `target`. */
const materialize = async (repo, reference, target) => {
  const tree = await git(repo, 'ls-tree', '-r', '--name-only', reference);
  const wanted = tree.split('\n').filter((file) => {
    const base = path.posix.basename(file);
    return (
      ['.npmrc', 'package-lock.json', 'package.json'].includes(base) &&
      !file.split('/').includes('node_modules')
    );
  });
  for (const file of wanted) {
    const destination = path.join(target, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await writeFile(
      destination,
      await git(repo, 'show', '--no-textconv', `${reference}:${file}`),
    );
  }
};

const planRepo = async (root, out, result) => {
  const repo = path.join(root, result.repo);
  const target = path.join(out, result.repo.replaceAll('/', '__'));
  const plan = { lockfiles: [], repo: result.repo };
  try {
    await materialize(repo, result.reference, target);
  } catch (error) {
    return { ...plan, error: error.message.split('\n')[0] };
  }
  const flagged = result.lockfiles.filter((lock) => lock.findings?.length);
  for (const { findings, lockfile } of flagged) {
    try {
      const step = await climb(path.join(target, path.dirname(lockfile)));
      plan.lockfiles.push({
        left: step.findings.map(
          (finding) => `${finding.name}@${finding.versions.join(',')}`,
        ),
        lockfile,
        specs: step.specs,
        tier: step.tier,
        was: names(findings, 'direct'),
      });
    } catch (error) {
      plan.lockfiles.push({
        error: (error.stderr || error.message).trim().slice(0, 600),
        lockfile,
        tier: 'failed',
      });
    }
  }
  return plan;
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      only: { type: 'string' },
      out: { type: 'string' },
      report: { type: 'string' },
      root: {
        default: path.join(os.homedir(), 'Nextcloud/mikmac/dev'),
        type: 'string',
      },
    },
  });
  const only = values.only?.split(',');
  const report = await readJson(values.report);
  const results = report.filter(
    (result) =>
      (!only || only.includes(result.repo)) &&
      result.lockfiles.some((lock) => lock.findings?.length),
  );
  await mkdir(values.out, { recursive: true });
  const plans = await pool(results, 6, (result) =>
    planRepo(values.root, values.out, result),
  );
  await writeFile(
    path.join(values.out, 'plan.json'),
    JSON.stringify(plans, null, 2),
  );
  for (const plan of plans) {
    for (const lock of plan.lockfiles) {
      const detail = lock.specs?.join(' ') ?? lock.error?.split('\n')[0] ?? '';
      console.log(
        `${lock.tier.padEnd(8)} ${plan.repo}/${lock.lockfile} ${detail} ${lock.left?.join(' ') ?? ''}`.trimEnd(),
      );
    }
    if (plan.error) {
      console.log(`failed   ${plan.repo}: ${plan.error}`);
    }
  }
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
