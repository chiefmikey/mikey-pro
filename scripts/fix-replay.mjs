#!/usr/bin/env node
// Replays `eslint --fix` over real repos without writing a byte, and names every
// file the fix would stop from parsing, and every file it could not lint. Run it
// before releasing a change to a fixable rule:
//   node scripts/fix-replay.mjs [--config <eslint config>] <repo>...
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ESLint } from 'eslint';
import ts from 'typescript';

import { staleDependencies } from './stale-dependencies.mjs';

const SCRIPT = /\.(?:[cm]?[jt]s|[jt]sx)$/u;
// A repo with nothing installed still names our package in its Prettier config.
// Prettier reads that in a worker thread, which loads the fallback from here.
const resolver = pathToFileURL(
  path.join(import.meta.dirname, 'fix-replay-resolve.mjs'),
);
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS ?? ''} --import ${resolver.href}`;

// Bigger tracked files are bundles and data, which nobody's hook rewrites.
const MAX_BYTES = 100_000;

const parses = (file, code) =>
  ts.createSourceFile(file, code, ts.ScriptTarget.Latest, false)
    .parseDiagnostics.length === 0;

const parsesOnDisk = (file) => parses(file, readFileSync(file, 'utf8'));

const trackedScripts = (repo) =>
  execFileSync('git', ['-C', repo, 'ls-files', '-z'], {
    encoding: 'utf8',
    maxBuffer: 2 ** 28,
  })
    .split('\0')
    .filter((file) => SCRIPT.test(file) && !file.endsWith('.min.js'))
    .map((file) => path.join(repo, file))
    .filter((file) => {
      const stats = statSync(file, { throwIfNoEntry: false });
      return stats?.isFile() && stats.size <= MAX_BYTES;
    });

const replay = async (repo, overrideConfigFile) => {
  const files = trackedScripts(repo);
  const eslint = new ESLint({
    cwd: repo,
    errorOnUnmatchedPattern: false,
    fix: true,
    overrideConfigFile,
    warnIgnored: false,
  });
  const results = files.length > 0 ? await eslint.lintFiles(files) : [];
  const fixed = results.filter(({ output }) => output !== undefined);
  const broken = fixed.filter(
    ({ filePath, output }) =>
      !parses(filePath, output) && parsesOnDisk(filePath),
  );
  // A file ESLint could not read was never fixed, so it proves nothing.
  const unchecked = results.filter(
    ({ filePath, messages, output }) =>
      output === undefined &&
      messages.some(({ fatal }) => fatal) &&
      parsesOnDisk(filePath),
  );
  const unformatted = results.filter(({ messages }) =>
    messages.some(({ ruleId }) => ruleId === 'prettier/prettier'),
  );

  return {
    broken: broken.map(({ filePath }) => path.relative(repo, filePath)),
    files: files.length,
    fixed: fixed.length,
    unchecked: unchecked.map(({ filePath }) => path.relative(repo, filePath)),
    unformatted: unformatted.map(({ filePath }) =>
      path.relative(repo, filePath),
    ),
  };
};

const args = process.argv.slice(2);
const flag = args.indexOf('--config');
const [, configFile] = flag === -1 ? [] : args.splice(flag, 2);
const config = path.resolve(
  configFile ?? path.join(import.meta.dirname, '../configs/index.js'),
);
const isWorker = args[0] === '--in-repo';

const report = async (repo) => {
  try {
    const result = await replay(repo, config);
    console.log(JSON.stringify({ repo: path.basename(repo), ...result }));
    return result.broken.length === 0 && result.unchecked.length === 0;
  } catch (error) {
    // Not a pass: the repo was not checked.
    console.log(
      JSON.stringify({
        error: error.message.split('\n')[0],
        repo: path.basename(repo),
      }),
    );
    return false;
  }
};

// The config takes its TypeScript root from the directory the process started
// in, as a consumer's does. Started anywhere else, TypeScript files can fail to
// parse and count as unbroken, so each repo gets a process of its own there.
const replayInside = (repo) =>
  spawnSync(
    process.execPath,
    [import.meta.filename, '--config', config, '--in-repo', repo],
    { cwd: repo, stdio: 'inherit' },
  ).status === 0;

// An older plugin than a fresh install gets has fixes of its own.
const stale = configFile
  ? []
  : staleDependencies(
      path.join(import.meta.dirname, '../configs/eslint-config'),
    );

if (isWorker) {
  process.exitCode = (await report(path.resolve(args[1]))) ? 0 : 1;
} else if (stale.length > 0) {
  console.error(
    `Not replayed, run \`npm install && npm run npm:install\`: ${stale.join(', ')}`,
  );
  process.exitCode = 1;
} else {
  // One repo at a time: each holds its own TypeScript programs.
  const passed = args.map((directory) => replayInside(path.resolve(directory)));
  process.exitCode = passed.every(Boolean) ? 0 : 1;
}
