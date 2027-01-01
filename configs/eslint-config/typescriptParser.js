// @typescript-eslint/parser, plus type information for files that no tsconfig
// includes (vitest.config.ts, test/ or e2e/ beside `include: ["src"]`).
//
// `parserOptions.project: true` turns each of those into a fatal parsing error,
// so nothing in the file gets linted. Such a file is parsed again with its own
// TypeScript program, built from the nearest tsconfig's compiler options, so
// every type-aware rule still runs on it. Those programs share what they can:
// per tsconfig, the parsed sources and the previous program.

import { createRequire } from 'node:module';
import path from 'node:path';

import upstream from '@typescript-eslint/parser';

import { projectsOf } from './typescriptProject.js';

// The rules read the program with the `typescript` the parser resolves, so build
// it with that one. This package's own dependency can be another major (a
// project on TypeScript 6 beside a nested 5.9), which crashes rules or has them
// report things that are not there.
const require = createRequire(import.meta.url);
const ts = createRequire(require.resolve('@typescript-eslint/parser'))(
  'typescript',
);

// The parser's wordings: one tsconfig, several, one with references, and the one
// it uses under `CI=true` or the ESLint command line when no
// `extraFileExtensions` is set.
const NOT_INCLUDED =
  /(?:that TSConfig does not include this file|none of those TSConfigs include this file|uses project "references" and doesn't include|not found in any of the provided project\(s\))/u;

const parseConfig = (configFile, system = ts.sys) => {
  const { config } = ts.readConfigFile(configFile, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(
    config,
    system,
    path.dirname(configFile),
    undefined,
    configFile,
  );
  return { configFile, parsed };
};

// A solution-style tsconfig has no compiler options of its own, so take those of
// the referenced config that includes the file, else of the first one.
const compilerSettings = (filePath) => {
  const configs = projectsOf(
    ts.findConfigFile(path.dirname(filePath), ts.sys.fileExists),
  ).map((file) => parseConfig(file));
  const { configFile, parsed } =
    configs.find((entry) =>
      entry.parsed.fileNames.some((name) => path.resolve(name) === filePath),
    ) ?? configs[0];
  return {
    configFile,
    // Ambient declarations (`declare global`, `*.svg` modules) still apply.
    declarations: parsed.fileNames.filter((name) =>
      /\.d\.[cm]?ts$/u.test(name),
    ),
    options: { ...parsed.options, noEmit: true },
  };
};

// Reads a tsconfig without listing the files it includes
const optionsOnly = { ...ts.sys, readDirectory: () => [] };

// Per tsconfig path: the configs holding its files, each with its `extends`
// chain applied.
const projectsByConfig = new Map();

const parsedProjects = (configFile) => {
  let projects = projectsByConfig.get(configFile);
  if (!projects) {
    const files = projectsOf(configFile);
    // Which files each includes matters only where there are several to choose
    const system = files.length > 1 ? ts.sys : optionsOnly;
    projects = files.map((file) => {
      const { parsed } = parseConfig(file, system);
      return {
        fileNames: new Set(parsed.fileNames.map((name) => path.resolve(name))),
        options: parsed.options,
      };
    });
    projectsByConfig.set(configFile, projects);
  }
  return projects;
};

/**
 * Whether the tsconfig governing `filePath` (the nearest one up, or the config
 * it references that includes the file) sets `allowImportingTsExtensions`.
 * Never throws; no tsconfig, or an unreadable one, answers false.
 * @param {string} filePath Absolute path of the file
 * @returns {boolean}
 */
export const allowsTsExtensions = (filePath) => {
  try {
    const configFile = ts.findConfigFile(
      path.dirname(filePath),
      ts.sys.fileExists,
    );
    if (!configFile) {
      return false;
    }
    const projects = parsedProjects(configFile);
    const { options } =
      projects.find(({ fileNames }) => fileNames.has(filePath)) ?? projects[0];
    return options.allowImportingTsExtensions === true;
  } catch {
    return false;
  }
};

// Per tsconfig path: `{ key, sources, program }`.
const caches = new Map();

const cacheFor = (configFile, options) => {
  // Other compiler options can parse the same text differently.
  const key = JSON.stringify(options);
  let cache = caches.get(configFile);
  if (cache?.key !== key) {
    cache = { key, sources: new Map() };
    caches.set(configFile, cache);
  }
  return cache;
};

// A file's disk state, so an editor session never reuses a stale parse.
const stampOf = (name) =>
  `${ts.sys.getModifiedTime(name)?.getTime()}:${ts.sys.getFileSize(name)}`;

const programFor = (filePath, code) => {
  const { configFile, declarations, options } = compilerSettings(filePath);
  const cache = cacheFor(configFile, options);
  const host = ts.createCompilerHost(options, true);
  const readSource = host.getSourceFile.bind(host);
  const isLinted = (name) => path.resolve(name) === filePath;
  host.getSourceFile = (name, languageVersion, ...rest) => {
    // The text ESLint is linting, which differs from disk in editors and
    // --fix. Never cached: importers get the disk copy.
    if (isLinted(name)) {
      return ts.createSourceFile(name, code, languageVersion, true);
    }
    const [, shouldCreate] = rest;
    const id = `${name}:${languageVersion.impliedNodeFormat}`;
    const stamp = stampOf(name);
    const cached = cache.sources.get(id);
    if (!shouldCreate && cached && cached.stamp === stamp) {
      return cached.sourceFile;
    }
    const sourceFile = readSource(name, languageVersion, ...rest);
    cache.sources.set(id, { sourceFile, stamp });
    return sourceFile;
  };
  cache.program = ts.createProgram({
    host,
    oldProgram: cache.program,
    options,
    rootNames: [filePath, ...declarations],
  });
  return cache.program;
};

export const parseForESLint = (code, parserOptions) => {
  try {
    return upstream.parseForESLint(code, parserOptions);
  } catch (error) {
    if (!NOT_INCLUDED.test(error.message)) {
      throw error;
    }
    const filePath = path.resolve(
      parserOptions.tsconfigRootDir ?? process.cwd(),
      parserOptions.filePath,
    );
    return upstream.parseForESLint(code, {
      ...parserOptions,
      filePath,
      programs: [programFor(filePath, code)],
      project: false,
    });
  }
};

// The parser's caches and the ones kept here
const clearCaches = () => {
  caches.clear();
  projectsByConfig.clear();
  upstream.clearCaches();
};

// Everything the parser offers, so a consumer can use either in its place
export const typescriptParser = {
  ...upstream,
  clearCaches,
  meta: {
    name: 'mikey-pro/typescript-parser',
    version: upstream.version,
  },
  parseForESLint,
};

// For a component's `lang="ts"` script block (Vue, Svelte), which allows no
// JSX: there `<T>(value: T)` is a generic and not a tag
export const typescriptScriptParser = {
  ...typescriptParser,
  meta: {
    name: 'mikey-pro/typescript-script-parser',
    version: upstream.version,
  },
  parseForESLint: (code, options) =>
    parseForESLint(code, {
      ...options,
      ecmaFeatures: { ...options.ecmaFeatures, jsx: false },
    }),
};
