import path from 'node:path';

import { ESLint } from 'eslint';

const configFile = path.join(
  import.meta.dirname,
  '../configs/eslint-config-svelte/index.js',
);

const component = `<script lang="ts">
  let copiedKey: string | null = null;
  const pad = (value: number): string => String(value);
  type Format = (value: number) => string;
  const format: Format = pad;
  let timer: NodeJS.Timeout | undefined;
</script>

<p>{copiedKey}{format(1)}{timer}</p>
`;

describe('Svelte components with lang="ts"', () => {
  let eslint;

  const lint = async (code) => {
    const [result] = await eslint.lintText(code, {
      filePath: path.join(import.meta.dirname, '../App.svelte'),
    });
    return result.messages;
  };

  beforeAll(async () => {
    eslint = new ESLint({ overrideConfigFile: configFile });
    await lint('<p>warm-up</p>\n');
  }, 240_000);

  it('parses type annotations', async () => {
    const messages = await lint(component);

    expect(messages.filter((message) => message.fatal)).toStrictEqual([]);
    // Core rules that misread TypeScript type syntax
    expect(
      messages.filter((message) =>
        ['no-undef', 'no-unused-vars'].includes(message.ruleId),
      ),
    ).toStrictEqual([]);
  });

  it('parses a generic arrow function', async () => {
    const messages = await lint(
      '<script lang="ts">\n  const pick = <T>(value: T): T => value;\n</script>\n\n<p>{pick(1)}</p>\n',
    );

    expect(messages.filter((message) => message.fatal)).toStrictEqual([]);
  });

  it('still parses plain JavaScript components', async () => {
    const messages = await lint(
      '<script>\n  const name = 1;\n</script>\n\n<p>{name}</p>\n',
    );

    expect(messages.filter((message) => message.fatal)).toStrictEqual([]);
  });
});
