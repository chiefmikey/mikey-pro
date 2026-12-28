/**
 * A CloudFront Function runs on cloudfront-js-2.0: ES 5.1 plus a short list of
 * later features. `eslint --fix` rewrote `const request = event.request;` into
 * destructuring there, which the runtime rejects with a SyntaxError. In such a
 * file no rule may ask for, or write, a form the runtime does not have.
 *
 * https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/functions-javascript-runtime-20.html
 */

import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

import { ESLint } from 'eslint';
import { parse } from 'espree';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const rootDir = path.join(import.meta.dirname, '..');
const configPath = path.join(rootDir, 'configs', 'eslint-config', 'index.js');
const eslintBin = path.join(
  rootDir,
  'node_modules',
  'eslint',
  'bin',
  'eslint.js',
);

// Every line is written the plain way, which some rule wants "modernised".
const tempting = `/* eslint-disable no-console -- logs reach CloudWatch */
// Rewrites viewer requests.
import cf from 'cloudfront';

const crypto = require('crypto');
const querystring = require('querystring');

var REDIRECT_HOST = '\${redirect_host}';
const ONE_YEAR = 31536000;
const ALLOWED = ['GET', 'HEAD'];
const store = cf.kvs();

function lastSegment(uri) {
  const parts = uri.split('/');
  return parts[parts.length - 1];
}

function copyHeaders(headers, extra) {
  const copy = Object.assign({}, headers);
  if (Object.prototype.hasOwnProperty.call(extra, 'host')) {
    copy.host = extra.host;
  }
  return JSON.parse(JSON.stringify(copy));
}

function joinAll(lists) {
  const numbers = [].concat(lists, [ONE_YEAR]);
  const largest = Math.max.apply(null, numbers);
  const cloned = Array.from(numbers);
  const ordered = numbers.slice().sort();
  const reversed = numbers.slice().reverse();
  const combined = lists
    .map((list) => list)
    .reduce((all, list) => all.concat(list), []);
  return [largest, cloned, ordered, reversed, combined];
}

function count(parts, fallback) {
  const name = fallback || 'anonymous';
  let total = 0;
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index];
    if (ALLOWED.indexOf(part) !== -1) {
      total += part.replace(/\\//g, '-').length;
    }
  }
  parts.forEach((part) => {
    console.log(name + part);
  });
  return total;
}

function decode(value) {
  let decoded = value;
  decoded = decoded || '';
  try {
    return querystring.parse(decoded);
  } catch (error) {
    return null;
  }
}

function sign(value, secret) {
  try {
    return crypto.createHmac('sha256', secret).update(value).digest('base64url');
  } catch (error) {
    console.log(error.message);
    throw new Error('the request signature could not be computed for this');
  }
}

async function handler(event) {
  const request = event.request;
  const headers = request.headers;
  const length = (await store.get('limit')).length;
  const signature = sign(lastSegment(request.uri), REDIRECT_HOST + ONE_YEAR + ALLOWED);
  const merged = copyHeaders(headers, { host: { value: REDIRECT_HOST } });
  const query = decode(request.querystring);
  const host = headers.host ? headers.host : merged.host;
  const options = {};
  options.total = count(request.uri.split('/'), signature) + length;
  request.headers = merged;
  request.uri = /^\\/www\\./.test(request.uri) ? '/' : request.uri;
  return { request, host, query, options, joined: joinAll([[1], [2]]) };
}
`;

const ORDINARY = {
  'src/common.js': `exports.handler = async function handler(event) {
  const request = event.request;
  return request;
};
`,
  'src/esm.js': `export const handler = async (event) => {
  const request = event.request;
  return request;
};
`,
  'src/module.js': `export function read(event) {
  const request = event.request;
  return request;
}
`,
};

const fixture = {
  'infra/rewrite.js': tempting,
  'package.json': JSON.stringify({ name: 'edge' }),
  ...ORDINARY,
};

let directory;

const write = (relative, content) => {
  const filePath = path.join(directory, relative);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');
  return filePath;
};

const linter = (fix) =>
  new ESLint({ cwd: directory, fix, overrideConfigFile: configPath });

// `--fix` until the text stops changing, as repeated commit hooks would.
const fixUntilStable = async (relative, content) => {
  let source = content;
  for (let pass = 0; pass < 10; pass += 1) {
    const filePath = write(relative, source);
    const [result] = await linter(true).lintText(source, { filePath });
    if (result.output === undefined) {
      return { messages: result.messages, source };
    }
    source = result.output;
  }
  throw new Error('--fix never settled');
};

const ASSIGNMENTS_UNSUPPORTED = new Set(['&&=', '||=', '??=']);
const NODES_UNSUPPORTED = new Set([
  'ArrayPattern',
  'AssignmentPattern',
  'ChainExpression',
  'ClassDeclaration',
  'ClassExpression',
  'ExportAllDeclaration',
  'ExportDefaultDeclaration',
  'ExportNamedDeclaration',
  'ForOfStatement',
  'ObjectPattern',
  'SpreadElement',
]);
// Builtins and methods the AWS list does not name
const NAMES_UNSUPPORTED = new Set([
  'at',
  'flat',
  'flatMap',
  'fromEntries',
  'hasOwn',
  'Map',
  'raw',
  'Reflect',
  'Set',
  'structuredClone',
  'toReversed',
  'toSorted',
]);

// What each check finds in a node, or nothing
const CHECKS = [
  (node) => NODES_UNSUPPORTED.has(node.type) && node.type,
  (node) =>
    node.type === 'Identifier' &&
    NAMES_UNSUPPORTED.has(node.name) &&
    `name ${node.name}`,
  (node) =>
    ASSIGNMENTS_UNSUPPORTED.has(node.operator) && `operator ${node.operator}`,
  (node) =>
    node.type === 'CatchClause' && !node.param && 'optional catch binding',
  (node) =>
    /[dsuv]/u.test(node.regex?.flags ?? '') && `flags ${node.regex.flags}`,
  (node) =>
    typeof node.value === 'number' &&
    node.raw.includes('_') &&
    'numeric separator',
  (node) =>
    typeof node.value === 'string' &&
    node.value.startsWith('node:') &&
    'node: specifier',
  (node) =>
    node.type === 'Property' && node.key.name === 'cause' && 'error cause',
];

const problemsWith = (node) =>
  CHECKS.map((check) => check(node)).filter(Boolean);

const walk = (node, visit) => {
  if (Array.isArray(node)) {
    for (const child of node) {
      walk(child, visit);
    }
  } else if (typeof node?.type === 'string') {
    visit(node);
    for (const value of Object.values(node)) {
      walk(value, visit);
    }
  }
};

const unsupportedForms = (source) => {
  const program = parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    tokens: true,
  });
  const found = [];
  walk(program, (node) => found.push(...problemsWith(node)));
  // A comma right before `)` is a trailing comma in arguments or parameters,
  // which is ES2017 syntax.
  program.tokens.forEach((token, index) => {
    if (token.value === ',' && program.tokens[index + 1]?.value === ')') {
      found.push(
        `trailing comma on line ${source.slice(0, token.start).split('\n').length}`,
      );
    }
  });
  return found;
};

const rulesOn = async (relative) => {
  const { rules } = await linter(false).calculateConfigForFile(
    path.join(directory, relative),
  );
  return rules['prefer-destructuring'][0];
};

beforeAll(async () => {
  directory = mkdtempSync(path.join(tmpdir(), 'mikey-pro-edge-'));
  for (const [relative, content] of Object.entries(fixture)) {
    write(relative, content);
  }
  await linter(false).lintText('export const warm = 1;\n', {
    filePath: write('warm.js', 'export const warm = 1;\n'),
  });
}, 240_000);

afterAll(() => {
  rmSync(directory, { force: true, recursive: true });
});

describe('a CloudFront Function', () => {
  it('is left in syntax the runtime has, with nothing asking for more', async () => {
    const { messages, source } = await fixUntilStable(
      'infra/rewrite.js',
      tempting,
    );

    expect(unsupportedForms(source)).toStrictEqual([]);
    // What is left asks for nothing the runtime lacks.
    expect(
      messages
        .map(({ ruleId }) => ruleId)
        .toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual([
      'no-template-curly-in-string',
      'security/detect-object-injection',
      'sonarjs/prefer-object-literal',
    ]);
  }, 240_000);

  it('still reports real bugs', async () => {
    const source = `function handler(event) {
  if (event.request === event.request) {
    return undefinedName;
  }
  return event;
}
`;
    const filePath = write('infra/bug.js', source);
    const [{ messages }] = await linter(false).lintText(source, { filePath });
    const ruleIds = messages.map(({ ruleId }) => ruleId);

    expect(ruleIds).toContain('no-self-compare');
    expect(ruleIds).toContain('no-undef');
    expect(ruleIds).not.toContain('no-unused-vars');
  });

  it.each([
    ['a long header comment', `/*\n * ${'x '.repeat(400)}\n */\n`],
    ['an eslint-disable line', '/* eslint-disable no-var */\n'],
    ['a template variable', `var HOST = '\${host}';\n`],
    ['helpers first', 'function helper() {\n  return 1;\n}\n'],
    ['the cloudfront import', "import cf from 'cloudfront';\n"],
  ])('is recognised after %s, with CRLF too', async (name, header) => {
    const source = `${header}async function handler(event) {\n  return event;\n}\n`;
    const slug = name.replaceAll(/\W/gu, '');
    write(`shapes/${slug}.js`, source);
    write(`shapes/${slug}Crlf.js`, source.replaceAll('\n', '\r\n'));

    await expect(rulesOn(`shapes/${slug}.js`)).resolves.toBe(0);
    await expect(rulesOn(`shapes/${slug}Crlf.js`)).resolves.toBe(0);
  });

  const body = 'function handler(event) {\n  return event;\n}\n';

  it.each([
    ['exports.handler', `${body}exports.handler = handler;\n`],
    ['module.exports', `${body}module.exports = { handler };\n`],
    [
      'a guarded module.exports',
      `${body}if (typeof module !== 'undefined') {\n  module.exports = handler;\n}\n`,
    ],
    ['an ES export', `${body}export { handler };\n`],
    ['an exported declaration', `export ${body}`],
    ['another import', `import fs from 'node:fs';\n${body}`],
    [
      'another parameter',
      'function handler(request) {\n  return request;\n}\n',
    ],
    ['a nested handler', `function outer() {\n${body}return handler;\n}\n`],
    ['a comment naming it', `// function handler(event)\nconst a = 1;\n`],
    ['a syntax error', 'function handler(event) {\n'],
  ])('is not %s', async (name, source) => {
    const relative = `others/${name.replaceAll(/\W/gu, '')}.js`;
    write(relative, source);

    await expect(rulesOn(relative)).resolves.toBe(1);
  });

  it('treats a file that does not exist as ordinary', async () => {
    await expect(rulesOn('others/missing.js')).resolves.toBe(1);
  });

  it.each(Object.keys(ORDINARY))(
    'leaves prefer-destructuring on in %s',
    async (relative) => {
      const filePath = path.join(directory, relative);
      const [{ messages }] = await linter(false).lintText(ORDINARY[relative], {
        filePath,
      });

      expect(messages.map(({ ruleId }) => ruleId)).toContain(
        'prefer-destructuring',
      );
    },
  );

  it('is recognised by a command-line run over a directory', async () => {
    write('infra/rewrite.js', tempting);
    write('infra/notes.txt', 'function handler(event) {}\n');
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [eslintBin, '--config', configPath, '--format', 'json', 'infra', 'src'],
      { cwd: directory, maxBuffer: 16 * 1024 * 1024 },
    ).catch((error) => error);
    const results = new Map(
      JSON.parse(stdout).map((result) => [
        path.basename(result.filePath),
        result.messages.map(({ ruleId }) => ruleId),
      ]),
    );

    expect(results.get('rewrite.js')).not.toContain('prefer-destructuring');
    expect(results.get('common.js')).toContain('prefer-destructuring');
    expect(results.has('notes.txt')).toBe(false);
  }, 240_000);
});
