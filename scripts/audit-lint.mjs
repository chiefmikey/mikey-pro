// Runs commands for audit-ship, and measures what eslint reports for a folder.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readdir, readFile, realpath, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const MINUTE = 60_000;
const FORMATTER = path.join(import.meta.dirname, 'lint-counts-formatter.mjs');
const ESLINT_CONFIG = /^eslint\.config\.[cm]?[jt]s$/u;

export const readJson = async (file) =>
  JSON.parse(await readFile(file, 'utf8'));

// A loaded machine runs everything slower, and a healthy repo must not be held
// for that: the limit grows with the load per core, up to eight times.
export const timeLimit = (minutes, load, cpus) =>
  minutes * MINUTE * Math.min(8, Math.max(1, load / cpus));

// Exit status instead of a throw: a failing check is a result to compare.
export const attempt = async (cwd, [command, ...arguments_], minutes = 15) => {
  try {
    const { stderr, stdout } = await run(command, arguments_, {
      cwd,
      env: { ...process.env, CI: 'true' },
      maxBuffer: 256 * 1024 * 1024,
      timeout: Math.round(
        timeLimit(minutes, os.loadavg()[0], os.availableParallelism()),
      ),
    });
    return { code: 0, output: `${stdout}${stderr}`, stdout, timedOut: false };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : 124,
      output: `${error.stdout ?? ''}${error.stderr ?? error.message}`,
      stdout: error.stdout ?? '',
      // Also set when the output overflows, which more time would not fix.
      timedOut:
        Boolean(error.killed) &&
        error.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER',
    };
  }
};

// Errors per rule id. A file eslint could not parse has no rule.
const byRule = (results) => {
  const rules = {};
  for (const { messages } of results) {
    for (const { fatal, ruleId, severity } of messages) {
      if (severity === 2) {
        const rule = fatal ? 'parse error' : (ruleId ?? 'no rule');
        rules[rule] = (rules[rule] ?? 0) + 1;
      }
    }
  }
  return rules;
};

// The root when it has a config, else each tracked folder that has one. A folder
// at or under another lockfile belongs to that one.
const lintFolders = async (directory) => {
  const names = await readdir(directory);
  if (names.some((name) => ESLINT_CONFIG.test(name))) {
    return ['.'];
  }
  const { stdout } = await attempt(directory, [
    'git',
    'ls-files',
    '--',
    '*eslint.config.*',
    '*package-lock.json',
  ]);
  const tracked = stdout.split('\n');
  const others = tracked
    .filter((file) => path.basename(file) === 'package-lock.json')
    .map((file) => path.dirname(file))
    .filter((folder) => folder !== '.');
  const folders = tracked
    .filter((file) => ESLINT_CONFIG.test(path.basename(file)))
    .map((file) => path.dirname(file))
    .filter((folder) =>
      others.every((other) => !`${folder}/`.startsWith(`${other}/`)),
    );
  return folders.length > 0 ? [...new Set(folders)] : ['.'];
};

// eslint puts its reason under a version banner and above a stack trace, so
// there the tail of the output would be stack frames.
const lintFailure = (output) => {
  const [, message] = output.split(/^ESLint: .*$/mu);
  return message === undefined
    ? output.trim().slice(-300).trim()
    : message
        .replaceAll(/^\s+at .*$/gmu, '')
        .trim()
        .slice(0, 300);
};

const eslintIn = (directory) =>
  path.join(directory, 'node_modules/.bin/eslint');

const lintFolder = async (cwd, binary) => {
  const report = path.join(cwd, '.audit-lint.json');
  const { code, output, timedOut } = await attempt(cwd, [
    binary,
    '.',
    '--format',
    FORMATTER,
    '--output-file',
    report,
  ]);
  if (!existsSync(report)) {
    const error = timedOut
      ? 'eslint ran out of time'
      : lintFailure(output) || `eslint exited ${code}`;
    const failed = { code, error, errors: null, fatal: null };
    return timedOut ? { ...failed, timedOut } : failed;
  }
  const results = await readJson(report);
  await rm(report);
  return { code, results };
};

// Whether git tracks each file. What a build writes is linted like any other file
// but is not in the clean checkout CI lints, and it appears between the two
// measures. Outside a git checkout everything counts.
const trackedFilter = async (directory) => {
  const { code, stdout } = await attempt(directory, [
    'git',
    'ls-files',
    '--others',
    '--directory',
    '-z',
  ]);
  const untracked = code === 0 ? stdout.split('\0').filter(Boolean) : [];
  const root = await realpath(directory);
  return ({ filePath }) => {
    if (!filePath) {
      return true;
    }
    const name = path.relative(root, filePath).split(path.sep).join('/');
    return !untracked.some((entry) =>
      entry.endsWith('/') ? name.startsWith(entry) : name === entry,
    );
  };
};

// `fatal` counts files eslint could not parse at all. A null result means no
// eslint; null counts mean a run wrote no report, and `error` says why.
export const lintCounts = async (directory) => {
  const folders = await lintFolders(directory);
  const runs = folders.map((folder) => {
    const cwd = path.join(directory, folder);
    const own = eslintIn(cwd);
    return { binary: existsSync(own) ? own : eslintIn(directory), cwd };
  });
  if (!runs.some(({ binary }) => existsSync(binary))) {
    return null;
  }
  const results = [];
  let code = 0;
  for (const { binary, cwd } of runs) {
    const linted = await lintFolder(cwd, binary);
    if (!linted.results) {
      return linted;
    }
    code = Math.max(code, linted.code);
    results.push(...linted.results);
  }
  const counted = results.filter(await trackedFilter(directory));
  const total = (key) => counted.reduce((sum, file) => sum + file[key], 0);
  return {
    code,
    errors: total('errorCount'),
    fatal: total('fatalErrorCount'),
    rules: byRule(counted),
  };
};

/** `{ rule: [before, after] }` for what rose; nothing without both reports. */
export const rose = (before, after) =>
  before?.rules && after?.rules
    ? Object.fromEntries(
        Object.entries(after.rules)
          .map(([rule, count]) => [rule, [before.rules[rule] ?? 0, count]])
          .filter(([, [was, now]]) => now > was),
      )
    : undefined;
