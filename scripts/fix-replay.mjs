#!/usr/bin/env node
// Replays `eslint --fix` over real repos without writing a byte, and names every
// file the fix would stop from parsing. Run it before releasing a change to a
// fixable rule:
//   node scripts/fix-replay.mjs [--config <eslint config>] <repo>...
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ESLint } from 'eslint';
import ts from 'typescript';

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
      !parses(filePath, output) &&
      parses(filePath, readFileSync(filePath, 'utf8')),
  );
  const unformatted = results.filter(({ messages }) =>
    messages.some(({ ruleId }) => ruleId === 'prettier/prettier'),
  );

  return {
    broken: broken.map(({ filePath }) => path.relative(repo, filePath)),
    files: files.length,
    fixed: fixed.length,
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

let isBroken = false;
for (const repo of args.map((directory) => path.resolve(directory))) {
  try {
    // One repo at a time: each holds its own TypeScript programs.
    const report = await replay(repo, config);
    isBroken ||= report.broken.length > 0;
    console.log(JSON.stringify({ repo: path.basename(repo), ...report }));
  } catch (error) {
    // Not a pass: the repo was not checked.
    isBroken = true;
    console.log(
      JSON.stringify({
        error: error.message.split('\n')[0],
        repo: path.basename(repo),
      }),
    );
  }
}
process.exitCode = isBroken ? 1 : 0;
