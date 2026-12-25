#!/usr/bin/env node
// A fix can need a newer Node than the repo's CI, image or deploy asks for.
// Checks run on this machine's own Node never show that, so compare the pins
// with what the newly installed packages declare.
//
//   node scripts/audit-node-pins.mjs REPO [REFERENCE]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';

import semver from 'semver';

import { git } from './audit-sweep.mjs';

const PIN_FILE =
  /(?:^|\/)(?:\.(?:gitea|github)\/workflows\/[^/]+\.ya?ml|Dockerfile[^/]*|\.nvmrc|\.node-version)$/u;
const VERSION = String.raw`v?(\d+(?:\.(?:\d+|x))*)`;
const PIN_PATTERNS = [
  // eslint-disable-next-line security/detect-non-literal-regexp -- built from the constant VERSION pattern, never from input
  new RegExp(String.raw`node-version:\s*['"]?${VERSION}`, 'gu'),
  // eslint-disable-next-line security/detect-non-literal-regexp -- built from the constant VERSION pattern, never from input
  new RegExp(
    String.raw`(?:^FROM(?:\s+--\S+)?\s+|(?:image|container):\s*['"]?)(?:\S*/)?node:${VERSION}`,
    'gmu',
  ),
];

/** The Node versions `file` asks for. */
export const nodePins = (file, text) => {
  if (/(?:^|\/)\.(?:nvmrc|node-version)$/u.test(file)) {
    // eslint-disable-next-line security/detect-non-literal-regexp -- built from the constant VERSION pattern, never from input
    const version = new RegExp(`^${VERSION}$`, 'u').exec(text.trim())?.[1];
    return version ? [version] : [];
  }
  const listed = [...text.matchAll(/node-version:\s*\[([^\]]*)\]/gu)].flatMap(
    // eslint-disable-next-line security/detect-unsafe-regex -- linear: no two repeats can match the same text
    ([, list]) => list.match(/\d+(?:\.(?:\d+|x))*/gu) ?? [],
  );
  const single = PIN_PATTERNS.flatMap((pattern) =>
    [...text.matchAll(pattern)].map((match) => match[1]),
  );
  return [...new Set([...listed, ...single])];
};

// "18" means the newest 18, so any version of that line may satisfy a range.
// A binary built for one platform follows its parent's requirement and is often
// stricter for hardware nobody here runs, so it is left out.
const supports = (entry, pin) => {
  const wanted = entry?.engines?.node;
  return (
    !wanted ||
    Boolean(entry.os ?? entry.cpu) ||
    !semver.validRange(wanted) ||
    semver.intersects(pin.split('.').length < 3 ? `${pin}.x` : pin, wanted)
  );
};

/**
 * One line per pin that a package new in lockfile `after` cannot run on. A
 * package that already could not before the change is not reported.
 */
export const outgrown = (pins, before, after) =>
  pins.flatMap(({ file, version }) => {
    const broken = Object.entries(after.packages ?? {}).filter(
      ([key, entry]) => {
        const old = before.packages?.[key];
        return (
          old?.version !== entry.version &&
          !supports(entry, version) &&
          (!old || supports(old, version))
        );
      },
    );
    if (broken.length === 0) {
      return [];
    }
    const named = broken
      .slice(0, 3)
      .map(
        ([key, entry]) =>
          `${key.split('node_modules/').at(-1)}@${entry.version} needs ${entry.engines.node}`,
      );
    return [
      `${file} asks for Node ${version}, too old for ${broken.length} package(s): ${named.join('; ')}`,
    ];
  });

// A workflow can install anything; an image or version file only its own folder.
const applies = (pinFile, lockfile) => {
  const folder = path.posix.dirname(pinFile);
  return (
    /(?:^|\/)workflows\//u.test(pinFile) ||
    folder === '.' ||
    lockfile.startsWith(`${folder}/`)
  );
};

/** `outgrown` for one lockfile of the checkout at `tree`, against `reference`. */
export const nodePinProblems = async (tree, lockfile, reference = 'HEAD') => {
  const files = await git(tree, 'ls-files');
  const pins = [];
  const pinFiles = files
    .split('\n')
    .filter((name) => PIN_FILE.test(name) && applies(name, lockfile));
  for (const file of pinFiles) {
    const text = await readFile(path.join(tree, file), 'utf8');
    pins.push(...nodePins(file, text).map((version) => ({ file, version })));
  }
  if (pins.length === 0) {
    return [];
  }
  const before = await git(
    tree,
    'show',
    '--no-textconv',
    `${reference}:${lockfile}`,
  );
  const after = await readFile(path.join(tree, lockfile), 'utf8');
  return outgrown(pins, JSON.parse(before), JSON.parse(after)).map(
    (problem) => `${lockfile}: ${problem}`,
  );
};

const main = async () => {
  const { positionals } = parseArgs({ allowPositionals: true });
  const [tree, reference = 'HEAD'] = positionals;
  if (!tree) {
    throw new Error('usage: audit-node-pins.mjs REPO [REFERENCE]');
  }
  const lockfiles = await git(tree, 'ls-files', '*package-lock.json');
  const found = [];
  for (const lockfile of lockfiles.split('\n').filter(Boolean)) {
    try {
      found.push(...(await nodePinProblems(tree, lockfile, reference)));
    } catch (error) {
      // A lockfile the reference never had has nothing to compare against.
      found.push(`${lockfile}: not compared (${error.message.split('\n')[0]})`);
    }
  }
  console.log([...new Set(found)].join('\n'));
  process.exitCode = found.length > 0 ? 1 : 0;
};

if (process.argv[1] === import.meta.filename) {
  await main();
}
