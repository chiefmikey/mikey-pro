import { randomBytes } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { ESLint } from 'eslint';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { REPORT_ONLY_WHEN_TYPED } from '../configs/eslint-config/typeSafeFixes.js';
import { TYPED_CASES } from './typed-autofix-cases.js';
import { CORE, REACT, warmUp } from './warm-up.js';

warmUp(CORE, REACT);

const rootDir = path.join(import.meta.dirname, '..');
const coreConfigFile = path.join(
  rootDir,
  'configs',
  'eslint-config',
  'index.js',
);
const reactConfigFile = path.join(
  rootDir,
  'configs',
  'eslint-config-react',
  'index.js',
);

/**
 * Helper: run ESLint with fix: true on a code snippet and assert no crash.
 * Returns the first LintResult.
 */
async function autofixText(code, filePath, configFile) {
  const eslint = new ESLint({
    fix: true,
    overrideConfigFile: configFile,
  });
  const results = await eslint.lintText(code, { filePath });

  return results[0];
}

/**
 * Write a temporary .ts file under the project root so that:
 *   1. tsconfig.json's `include: ["**\/*.ts"]` picks it up, and
 *   2. typescript-eslint's `project: true` can resolve it.
 * Returns the absolute file path; caller is responsible for cleanup.
 */
function writeTempTsFile(code) {
  const filename = `autofix-tmp-${randomBytes(6).toString('hex')}.ts`;
  const filePath = path.join(rootDir, filename);
  writeFileSync(filePath, code, 'utf8');
  return filePath;
}

describe('ESLint Auto-Fix — unicorn plugin', () => {
  it('should auto-fix unicorn/prefer-string-slice without crashing', async () => {
    // This is the exact rule that crashed in eslint-plugin-unicorn v62 with
    // "TypeError: 'text' must be a string" when the fixer ran.
    const code = `const x = 'hello'.substring(1);\nexport default x;\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    // If a fix was applied, output must be a non-empty string
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix unicorn/prefer-node-protocol without crashing', async () => {
    // unicorn/prefer-node-protocol rewrites `require('path')` → `require('node:path')`
    // (and import statements equivalently).
    const code = `import { join } from 'path';\nexport const x = join('a', 'b');\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix unicorn/prefer-includes without crashing', async () => {
    const code = `const arr = [1, 2, 3];\nconst has = arr.indexOf(2) !== -1;\nexport default has;\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix unicorn/prefer-string-replace-all without crashing', async () => {
    const code = `const s = 'hello world';\nconst r = s.replace(/o/g, '0');\nexport default r;\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

describe('ESLint Auto-Fix — simple-import-sort plugin', () => {
  it('should auto-fix simple-import-sort/imports without crashing', async () => {
    // Imports deliberately out of order; simple-import-sort should reorder them.
    const code = [
      `import { z } from 'zod';`,
      `import { join } from 'node:path';`,
      `import { readFileSync } from 'node:fs';`,
      ``,
      `export const x = join(z.string().parse('a'), readFileSync('b', 'utf8'));`,
      ``,
    ].join('\n');
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix simple-import-sort/exports without crashing', async () => {
    const code = `export { z } from 'zod';\nexport { join } from 'node:path';\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

describe('ESLint Auto-Fix — prettier plugin', () => {
  it('should auto-fix prettier/prettier formatting without crashing', async () => {
    // Intentionally bad formatting: no trailing newline, inconsistent quotes.
    const code = `const x = "hello";\nexport default x;`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

describe('ESLint Auto-Fix — perfectionist plugin', () => {
  it('should auto-fix perfectionist/sort-imports without crashing', async () => {
    // perfectionist/sort-imports is a fixable rule that re-orders imports.
    const code = [
      `import { z } from 'zod';`,
      `import { join } from 'node:path';`,
      ``,
      `export const x = join(z.string().parse('a'));`,
      ``,
    ].join('\n');
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix perfectionist/sort-named-exports without crashing', async () => {
    const code = `export { z, a, m } from 'some-module';\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

describe('ESLint Auto-Fix — import-x plugin', () => {
  it('should auto-fix import-x/first without crashing', async () => {
    // import-x/first: imports must come before other statements.
    const code = [
      `const x = 1;`,
      `import { join } from 'node:path';`,
      `export default join(String(x));`,
      ``,
    ].join('\n');
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix import-x/newline-after-import without crashing', async () => {
    // Missing blank line between last import and first statement.
    const code = `import { join } from 'node:path';\nconst x = join('a', 'b');\nexport default x;\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

describe('ESLint Auto-Fix — @typescript-eslint plugin', () => {
  it('should auto-fix @typescript-eslint/prefer-as-const in .ts files without crashing', async () => {
    // prefer-as-const: `const x = 'hello' as 'hello'` → `const x = 'hello' as const`
    // This is a fixable, non-type-aware rule — but we still use a real on-disk
    // file so typescript-eslint's `project: true` parser resolves cleanly.
    const code = `const x = 'hello' as 'hello';\nexport default x;\n`;
    const filePath = writeTempTsFile(code);
    let result;
    try {
      const eslint = new ESLint({
        fix: true,
        overrideConfigFile: coreConfigFile,
      });
      const results = await eslint.lintFiles([filePath]);
      result = results[0];
    } finally {
      rmSync(filePath, { force: true });
    }

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix @typescript-eslint/no-useless-constructor without crashing', async () => {
    // no-useless-constructor is fixable (removes empty constructors).
    const code = [
      `export class Foo {`,
      `  public constructor() {}`,
      `}`,
      ``,
    ].join('\n');
    const filePath = writeTempTsFile(code);
    let result;
    try {
      const eslint = new ESLint({
        fix: true,
        overrideConfigFile: coreConfigFile,
      });
      const results = await eslint.lintFiles([filePath]);
      result = results[0];
    } finally {
      rmSync(filePath, { force: true });
    }

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

describe('ESLint Auto-Fix — React config', () => {
  it('should auto-fix unicorn/prefer-string-slice in React files without crashing', async () => {
    const code = [
      `import React from 'react';`,
      ``,
      `export default function Foo() {`,
      `  const x = 'hello'.substring(1);`,
      `  return React.createElement('div', null, x);`,
      `}`,
      ``,
    ].join('\n');
    const result = await autofixText(code, 'test-fix.jsx', reactConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix prettier formatting in React files without crashing', async () => {
    const code = [
      `import React from 'react'`,
      ``,
      `export default function Bar()   {`,
      `return React.createElement("div", null, "hello")`,
      `}`,
      ``,
    ].join('\n');
    const result = await autofixText(code, 'test-fix.jsx', reactConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);

  it('should auto-fix simple-import-sort in React files without crashing', async () => {
    const code = [
      `import { useState } from 'react';`,
      `import React from 'react';`,
      ``,
      `export default function Baz() {`,
      `  const [n, setN] = useState(0);`,
      `  return React.createElement('button', { onClick: () => setN(n + 1) }, n);`,
      `}`,
      ``,
    ].join('\n');
    const result = await autofixText(code, 'test-fix.jsx', reactConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

describe('ESLint Auto-Fix — fixer output integrity', () => {
  it('should produce parseable JS output after fixing prefer-string-slice', async () => {
    const code = `const x = 'hello world'.substring(0, 5);\nexport default x;\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);

    // If a fix was produced, the output should still be valid JS (re-lintable
    // without fatal errors). This is the core regression check: a broken fixer
    // produces non-string output, which causes a crash on the second lint pass.
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');

      const eslint2 = new ESLint({
        fix: false,
        overrideConfigFile: coreConfigFile,
      });
      const results2 = await eslint2.lintText(result.output, {
        filePath: 'test-fix.js',
      });

      expect(results2[0].fatalErrorCount).toBe(0);
    }
  }, 10_000);

  it('should not crash when applying multiple fixable rules simultaneously', async () => {
    // Mix of violations from different plugins in one snippet.
    const code = [
      `import { z } from 'zod';`,
      `import { join } from 'path';`,
      ``,
      `const s = 'hello'.substring(1);`,
      `const arr = [1, 2, 3];`,
      `const has = arr.indexOf(2) !== -1;`,
      ``,
      `export default join(z.string().parse(s), String(has));`,
      ``,
    ].join('\n');
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result).toBeDefined();
    expect(result.fatalErrorCount).toBe(0);
    if (result.output !== undefined) {
      expect(typeof result.output).toBe('string');
      expect(result.output.length).toBeGreaterThan(0);
    }
  }, 10_000);
});

// The commit hook runs `eslint --fix` unattended, so no fix may turn a passing
// typecheck red. Every sample is fixed in one run and then type-checked.
const REPORTED_CASES = {
  // fitkit, 10.3.24: the fixes left TS2554, TS2345 and TS2339 behind.
  deliberateUndefinedArgument: [
    `const ms = (value: number | undefined): number => value ?? 0;`,
    `export const result = ms(undefined);`,
  ],
  filledArray: [
    `const luma = (values: number[]): number => values.length;`,
    `export const result = luma(Array(64).fill(9));`,
    `export const other = luma(new Array(64).fill(9));`,
  ],
  importMetaUrlOnly: [
    `import { dirname } from 'node:path';`,
    `import { fileURLToPath } from 'node:url';`,
    ``,
    `export const here = dirname(fileURLToPath(import.meta.url));`,
    `export const file = fileURLToPath(import.meta.url);`,
  ],
};

// The project's own types: `ImportMeta` has `url` and nothing newer.
const AMBIENT_TYPES = `interface ImportMeta { url: string }
declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string;
}
declare module 'node:path' {
  export function dirname(path: string): string;
  export function join(...paths: string[]): string;
  const path: { dirname: typeof dirname; join: typeof join };
  export default path;
}
`;

const STRICT_OPTIONS = {
  exactOptionalPropertyTypes: true,
  lib: ['ES2020', 'DOM'],
  module: 'ESNext',
  moduleResolution: 'bundler',
  noEmit: true,
  noImplicitReturns: true,
  noPropertyAccessFromIndexSignature: true,
  noUncheckedIndexedAccess: true,
  strict: true,
  target: 'ES2022',
  types: [],
};

describe('ESLint Auto-Fix — fixed TypeScript still type-checks', () => {
  const cases = { ...TYPED_CASES, ...REPORTED_CASES };
  let directory;
  let before;
  let after;
  let results;

  const fileOf = (name) => path.join(directory, `${name}.ts`);

  const typeErrors = () => {
    const { options } = ts.parseJsonConfigFileContent(
      { compilerOptions: STRICT_OPTIONS },
      ts.sys,
      directory,
    );
    const files = [...Object.keys(cases), 'env.d'].map((name) => fileOf(name));
    return ts
      .getPreEmitDiagnostics(ts.createProgram(files, options))
      .map(({ code, file, messageText }) => {
        const name = file ? path.basename(file.fileName) : '';
        const text = ts.flattenDiagnosticMessageText(messageText, ' ');
        return `${name} TS${code} ${text}`;
      });
  };

  beforeAll(async () => {
    directory = realpathSync(mkdtempSync(path.join(tmpdir(), 'typed-fix-')));
    writeFileSync(
      path.join(directory, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: STRICT_OPTIONS, include: ['*.ts'] }),
    );
    writeFileSync(
      path.join(directory, 'package.json'),
      '{ "name": "typed-fix", "type": "module" }',
    );
    writeFileSync(fileOf('env.d'), AMBIENT_TYPES);
    for (const [name, lines] of Object.entries(cases)) {
      writeFileSync(fileOf(name), `${lines.join('\n')}\n`);
    }
    before = typeErrors();

    const eslint = new ESLint({
      cwd: directory,
      fix: true,
      overrideConfigFile: coreConfigFile,
    });
    results = await eslint.lintFiles(
      Object.keys(cases).map((name) => fileOf(name)),
    );
    await ESLint.outputFixes(results);
    after = typeErrors();
  }, 600_000);

  afterAll(() => {
    rmSync(directory, { force: true, recursive: true });
  });

  const messagesFor = (name) =>
    results.find(({ filePath }) => filePath === fileOf(name)).messages;

  it('starts from samples that type-check', () => {
    expect(before).toEqual([]);
  });

  it('adds no type error and leaves every file parseable', () => {
    expect(after).toEqual([]);
    expect(results.filter((result) => result.fatalErrorCount > 0)).toHaveLength(
      0,
    );
  });

  it('keeps reporting what it no longer rewrites', () => {
    const rules = messagesFor('filledArray').map(({ ruleId }) => ruleId);
    expect(rules).toContain('unicorn/no-new-array');
  });

  it('names only rules the plugins still ship, each with a sample', () => {
    const reported = new Set(
      results.flatMap(({ messages }) => messages.map(({ ruleId }) => ruleId)),
    );
    const guarded = Object.entries(REPORT_ONLY_WHEN_TYPED).flatMap(
      ([plugin, names]) => names.map((name) => `${plugin}/${name}`),
    );
    expect(guarded.filter((rule) => !reported.has(rule))).toEqual([]);
  });
});

describe('ESLint Auto-Fix — JavaScript keeps its fixes', () => {
  it('still rewrites a report-only-when-typed rule in a .js file', async () => {
    const code = `export const list = [new Array(3).fill(0)];\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result.output).toContain('Array.from({ length: 3 })');
  });

  it('only reports it in a .js file that opts into checking', async () => {
    const code = `// @ts-check\nexport const list = [new Array(3).fill(0)];\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result.output ?? code).toContain('new Array(3)');
  });

  it('keeps a one-line if/else parseable', async () => {
    const code = `export function f(a) { if (a) { return 1; } else { return 2; } }\n`;
    const result = await autofixText(code, 'test-fix.js', coreConfigFile);

    expect(result.fatalErrorCount).toBe(0);
  });
});

// A wildcard import is rewritten from its line down to its last use, which used
// to cut a reformat in two and leave a `}` with no `{`.
describe('ESLint Auto-Fix — a wide fix across a reformat', () => {
  it('leaves TypeScript that still parses', async () => {
    const filePath = writeTempTsFile('export {};\n');
    const code = [
      `import * as path from 'node:path';`,
      ``,
      `export function read(count: number, name: string): string {`,
      `  let wants = '';`,
      `  if (count > 0 && name.length > 0 && name.startsWith('own') && name !== path.sep)`,
      `    {wants = 'own';}`,
      `  return wants;`,
      `}`,
      ``,
    ].join('\n');

    try {
      const result = await autofixText(code, filePath, coreConfigFile);

      expect(result.fatalErrorCount).toBe(0);
      expect(result.output).toContain("{\n    wants = 'own';\n  }");
    } finally {
      rmSync(filePath);
    }
  }, 10_000);
});

// Two rules that order the same names differently undo each other until ESLint
// gives up, and whatever was still to be fixed (the formatting) is left.
describe('ESLint Auto-Fix — one order for every list of names', () => {
  const names = ['ZED', 'gamma', 'aB', 'ab', 'a10', 'a2', '_under', '$dollar'];

  it.each([
    [
      'named imports',
      `import { ${names} } from './x';\nexport default [${names}];\n`,
    ],
    [
      'aliases',
      `import { b as a, a as b } from './x';\nexport default [a, b];\n`,
    ],
    [
      'destructured keys',
      `const { ${names} } = globalThis;\nexport default [${names}];\n`,
    ],
  ])(
    'settles %s and formats them',
    async (_label, code) => {
      const result = await autofixText(code, 'test-fix.js', coreConfigFile);

      expect(
        result.messages.filter((message) =>
          /sort|prettier/u.test(message.ruleId),
        ),
      ).toStrictEqual([]);
    },
    10_000,
  );
});
