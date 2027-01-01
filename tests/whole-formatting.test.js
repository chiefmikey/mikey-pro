// `eslint --fix` skips a fix that overlaps another rule's. A reformat split into
// one fix per edit was applied by halves, and the file no longer parsed.
import path from 'node:path';

import { Linter } from 'eslint';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

import coreConfig from '../configs/eslint-config/index.js';
import { CORE, warmUp } from './warm-up.js';

warmUp(CORE);

const cwd = path.join(import.meta.dirname, '..');

// The shape `curly` leaves for prettier, after conditions long enough to wrap:
// one edit adds the `{`, another takes the old one away.
const MESSY = `export function read(count, message) {
  let wants = '';
  if (count > 0 && message.length > 0 && message.startsWith('own') && message.trim())
    {wants = 'own';}
  return wants;
}

export function other(count, message) {
  if (count > 1 && message.length > 1 && message.startsWith('more') && message.trim())
    {return 'more';}
  return 'one';
}
`;

// No semicolon: prettier adds the `)` right where the statement ends.
const UNENDED = `export const view = <div className="a-rather-long-class-name"><span>And a rather long line of text</span></div>
`;

// A call prettier keeps spread out, and gives the comma it is missing.
const UNCOMMAED = `export function body(lines) {
  lines.push(
    'a string long enough that these two never fit on one line',
    'and a second one so that the call stays spread over lines'
  );
}
`;

// Like `unicorn/prefer-single-call`: it saw no comma, so it writes one with the
// argument it adds, past the `)`. Its edit never touches prettier's.
const appender = {
  plugins: {
    test: {
      rules: {
        append: {
          create: (context) => ({
            Program: (node) => {
              const { text } = context.sourceCode;
              const close = text.indexOf(')', text.indexOf("lines'"));
              if (!text.includes("'more'") && text[close - 4] !== ',') {
                context.report({
                  fix: (fixer) =>
                    fixer.replaceTextRange([close, close + 1], ", 'more')"),
                  message: 'append',
                  node,
                });
              }
            },
          }),
          meta: { fixable: 'code' },
        },
      },
    },
  },
  rules: { 'test/append': 'error' },
};

const parses = (code, file = 'a.ts') =>
  ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true).parseDiagnostics
    .length === 0;

// Stands for any other rule's fix: it rewrites a stretch of the file.
const MARK = '/* wide */\n';
const foreign = (range) => ({
  plugins: {
    test: {
      rules: {
        wide: {
          create: (context) => ({
            Program: (node) => {
              const { text } = context.sourceCode;
              // Once only: the next pass sees its mark and stays quiet.
              if (text.startsWith(MARK)) {
                return;
              }
              context.report({
                fix: (fixer) =>
                  fixer.replaceTextRange(range, MARK + text.slice(...range)),
                message: 'wide',
                node,
              });
            },
          }),
          meta: { fixable: 'code' },
        },
      },
    },
  },
  rules: { 'test/wide': 'error' },
});

const fix = (code, extra = [], name = 'whole-formatting-sample.js') =>
  new Linter({ cwd }).verifyAndFix(
    code,
    [
      ...coreConfig,
      { languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
      ...extra,
    ],
    { filename: path.join(cwd, name) },
  );

describe('prettier fixes next to another rule', () => {
  it.each([
    ['braces after long conditions', MESSY, 'sample.js'],
    ['parentheses at the end of a statement', UNENDED, 'sample.jsx'],
  ])('leaves a file that parses: %s', (_label, code, name) => {
    // One stretch from the top to the end of each word and mark.
    const stops = [...code.matchAll(/\S+/gu)].map(
      (match) => match.index + match[0].length,
    );
    const broken = stops.filter(
      (stop) => !parses(fix(code, [foreign([0, stop])], name).output, name),
    );

    expect(broken).toStrictEqual([]);
  });

  it('never applies a reformat in the same pass as another fix', () => {
    const { output } = fix(UNCOMMAED, [appender]);

    expect(parses(output)).toBe(true);
    // The other rule looked again, at the formatted text, and had nothing to do.
    expect(output).toContain("spread over lines',\n  );");
  });

  it('still formats the whole file when nothing is in the way', () => {
    const { messages, output } = fix(MESSY);

    expect(output).toContain("{\n    wants = 'own';\n  }");
    expect(output).toContain("{\n    return 'more';\n  }");
    expect(
      messages.filter((m) => m.ruleId === 'prettier/prettier'),
    ).toStrictEqual([]);
  });

  it('applies nothing when a comment switches off one of the edits', () => {
    const code = MESSY.replace(
      "{wants = 'own';}",
      "// eslint-disable-next-line prettier/prettier\n    {wants = 'own';}",
    );
    const { messages, output } = fix(code);

    expect(output).toBe(code);
    expect(messages.some((m) => m.ruleId === 'prettier/prettier')).toBe(true);
  });

  it('formats as usual around a comment no edit falls under', () => {
    const { output } = fix(
      `// eslint-disable-next-line prettier/prettier\nexport const kept = 1;\n${MESSY}`,
    );

    expect(output).toContain("{\n    wants = 'own';\n  }");
  });
});
