import path from 'node:path';

import { ESLint } from 'eslint';

import config from '../configs/eslint-config/index.js';

// The shared config lints Markdown, JSON, YAML and JavaScript too. A consumer
// override with no `files` reaches those, and a rule that needs type information threw there,
// which stopped the whole run.
describe('type-aware rules outside TypeScript files', () => {
  let eslint;

  const lint = async (text, filePath) => {
    const [result] = await eslint.lintText(text, {
      filePath: path.join(import.meta.dirname, '..', filePath),
    });
    return result.messages;
  };

  beforeAll(async () => {
    eslint = new ESLint({
      overrideConfig: [
        ...config,
        {
          rules: {
            '@typescript-eslint/no-unsafe-type-assertion': 'warn',
          },
        },
      ],
      overrideConfigFile: true,
    });
    await lint('# Warm up\n', 'warm-up.md');
  }, 240_000);

  it.each([
    ['notes.md', '# Notes\n'],
    ['data.json', '{}\n'],
    ['data.yml', 'name: value\n'],
    ['eslint.config.js', 'export default [];\n'],
  ])('stay silent on %s instead of crashing', async (filePath, text) => {
    const messages = await lint(text, filePath);
    expect(messages.filter((message) => message.fatal)).toStrictEqual([]);
  });
});
