// Picks `parserOptions.project` for type-aware linting. `project: true` takes the
// nearest tsconfig.json, and the "solution-style" one of the Vite and Angular CLI
// templates (`files: []` plus `references`) includes nothing, so every
// TypeScript file in such a project failed to parse. There the referenced
// configs are listed instead.

/* eslint-disable security/detect-non-literal-fs-filename -- the paths are derived from the tsconfig of the directory being linted, by design */
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

import { getStaticJSONValue, parseJSON } from 'jsonc-eslint-parser';

const TSCONFIG = 'tsconfig.json';

// `project: true` also finds packages with a tsconfig.json of their own, which
// the references do not name. At least one directory deep, so the root's
// solution file is not matched; typescript-eslint skips node_modules itself.
const NESTED_PACKAGES_GLOB = `./*/**/${TSCONFIG}`;

// A tsconfig is JSON with comments and trailing commas. Null when it is
// missing, unreadable or malformed.
const readTsconfig = (file) => {
  try {
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/u, '');
    return getStaticJSONValue(parseJSON(text, { jsonSyntax: 'JSONC' }));
  } catch {
    return null;
  }
};

// With `references` but neither `files` nor `include`, a tsconfig includes
// everything, so only an explicitly empty `files` counts.
const isSolutionStyle = (config) =>
  Array.isArray(config?.files) &&
  config.files.length === 0 &&
  config.include === undefined &&
  Array.isArray(config.references) &&
  config.references.length > 0;

const isFile = (file) => {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
};

// The file a reference names, as TypeScript reads it: a path ending in .json is
// the file itself, anything else is a directory holding a tsconfig.json.
const referencedFile = (fromDirectory, referencePath) => {
  const target = path.resolve(fromDirectory, referencePath);
  return target.endsWith('.json') ? target : path.join(target, TSCONFIG);
};

// The configs that hold the files of a solution-style one, following references
// to further solution-style configs. `visited` stops reference cycles.
const projectFiles = (solutionFile, solution, visited) =>
  solution.references.flatMap((reference) => {
    if (typeof reference?.path !== 'string') {
      return [];
    }
    const file = referencedFile(path.dirname(solutionFile), reference.path);
    if (visited.has(file) || !isFile(file)) {
      return [];
    }
    visited.add(file);
    const config = readTsconfig(file);
    return isSolutionStyle(config)
      ? projectFiles(file, config, visited)
      : [file];
  });

/**
 * The configs holding the files of `configFile`: the referenced ones when it is
 * solution-style, otherwise itself.
 * @param {string} configFile Path of a tsconfig
 * @returns {string[]} Never empty
 */
export const projectsOf = (configFile) => {
  const file = path.resolve(configFile);
  const config = readTsconfig(file);
  const files = isSolutionStyle(config)
    ? projectFiles(file, config, new Set([file]))
    : [];
  return files.length === 0 ? [file] : files;
};

const relativeToRoot = (root, file) => {
  const relative = path.relative(root, file).split(path.sep).join('/');
  return relative.startsWith('../') ? relative : `./${relative}`;
};

/**
 * The `parserOptions.project` value for the project in `rootDirectory`, to be
 * used with that directory as `tsconfigRootDir`. Never throws.
 * @param {string} rootDirectory Directory holding the root tsconfig.json
 * @returns {true | string[]} `true` (nearest tsconfig.json) unless the root one
 * is solution-style; then the configs it references, plus nested packages'
 */
export const detectTypescriptProject = (rootDirectory) => {
  const root = path.resolve(rootDirectory);
  const rootFile = path.join(root, TSCONFIG);
  const config = readTsconfig(rootFile);
  if (!isSolutionStyle(config)) {
    return true;
  }
  const files = projectFiles(rootFile, config, new Set([rootFile]));
  // With no reference to list, the glob alone may match nothing, which leaves
  // typed rules without type information; keep the usual parse error instead.
  return files.length === 0
    ? true
    : [
        ...files.map((file) => relativeToRoot(root, file)),
        NESTED_PACKAGES_GLOB,
      ];
};

// Computed once at module load, for the project being linted
export const typescriptProject = detectTypescriptProject(process.cwd());
