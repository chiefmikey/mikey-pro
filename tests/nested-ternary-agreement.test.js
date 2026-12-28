import path from 'node:path';

import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const rootDir = path.join(import.meta.dirname, '..');

// Prettier strips the parentheses `unicorn/no-nested-ternary` asks for, so with
// both on `eslint --fix` went round in circles on any nested ternary.
describe('nested ternaries under --fix', () => {
  it('settles, and still reports the nesting', async () => {
    const eslint = new ESLint({
      cwd: rootDir,
      fix: true,
      overrideConfigFile: path.join(
        rootDir,
        'configs',
        'eslint-config',
        'index.js',
      ),
    });
    const filePath = path.join(rootDir, 'test-files', 'nested-ternary.js');

    const [fixed] = await eslint.lintText(
      'export const pick = (a, b) => (a ? 1 : b ? 2 : 3);\n',
      { filePath },
    );
    const rules = fixed.messages.map((message) => message.ruleId);

    expect(rules).toContain('no-nested-ternary');
    expect(rules).not.toContain('unicorn/no-nested-ternary');
    expect(rules).not.toContain('prettier/prettier');
  });
});
