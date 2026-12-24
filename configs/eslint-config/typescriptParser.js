// @typescript-eslint/parser, plus type information for files that no tsconfig
// includes (vitest.config.ts, test/ or e2e/ beside `include: ["src"]`).
//
// `parserOptions.project: true` turns each of those into a fatal parsing error,
// so nothing in the file gets linted. Such a file is parsed again with its own
// TypeScript program, built from the nearest tsconfig's compiler options, so
// every type-aware rule still runs on it.

import path from 'node:path';

import {
  parseForESLint as typescriptEslintParser_parseForESLint,
  version,
} from '@typescript-eslint/parser';
import ts from 'typescript';

// The parser's two wordings (one tsconfig, several tsconfigs).
const NOT_INCLUDED =
  /(?:that TSConfig does not include this file|none of those TSConfigs include this file)/u;

const compilerSettings = (filePath) => {
  const configFile = ts.findConfigFile(
    path.dirname(filePath),
    ts.sys.fileExists,
  );
  const { config } = ts.readConfigFile(configFile, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(
    config,
    ts.sys,
    path.dirname(configFile),
    undefined,
    configFile,
  );
  return {
    // Ambient declarations (`declare global`, `*.svg` modules) still apply.
    declarations: parsed.fileNames.filter((name) =>
      /\.d\.[cm]?ts$/u.test(name),
    ),
    options: { ...parsed.options, noEmit: true },
  };
};

const programFor = (filePath, code) => {
  const { declarations, options } = compilerSettings(filePath);
  const host = ts.createCompilerHost(options, true);
  const readSource = host.getSourceFile.bind(host);
  const isLinted = (name) => path.resolve(name) === filePath;
  // The text ESLint is linting, which differs from disk in editors and --fix.
  host.getSourceFile = (name, languageVersion, ...rest) =>
    isLinted(name)
      ? ts.createSourceFile(name, code, languageVersion, true)
      : readSource(name, languageVersion, ...rest);
  return ts.createProgram([filePath, ...declarations], options, host);
};

export const parseForESLint = (code, parserOptions) => {
  try {
    return typescriptEslintParser_parseForESLint(code, parserOptions);
  } catch (error) {
    if (!NOT_INCLUDED.test(error.message)) {
      throw error;
    }
    const filePath = path.resolve(
      parserOptions.tsconfigRootDir ?? process.cwd(),
      parserOptions.filePath,
    );
    return typescriptEslintParser_parseForESLint(code, {
      ...parserOptions,
      filePath,
      programs: [programFor(filePath, code)],
      project: false,
    });
  }
};

export const typescriptParser = {
  meta: {
    name: 'mikey-pro/typescript-parser',
    version,
  },
  parseForESLint,
};
