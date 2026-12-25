import path from 'node:path';

import { ESLint } from 'eslint';

const configFile = path.join(
  import.meta.dirname,
  '../configs/eslint-config-vue/index.js',
);

const component = `<script setup lang="ts">
interface Props {
  title: string;
}
type Format = (value: number) => string;
defineProps<Props>();
const format: Format = (value: number): string => String(value);
let timer: NodeJS.Timeout | undefined;
</script>

<template>
  <div>{{ title }}{{ format(1) }}{{ timer }}</div>
</template>
`;

describe('Vue components with lang="ts"', () => {
  let eslint;

  const lint = async (code) => {
    const [result] = await eslint.lintText(code, {
      filePath: path.join(import.meta.dirname, '../AppTitle.vue'),
    });
    return result.messages;
  };

  beforeAll(async () => {
    eslint = new ESLint({ overrideConfigFile: configFile });
    await lint('<template><p>warm-up</p></template>\n');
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

  it.each([
    ['ts', 'const pick = <T>(value: T): T => value;'],
    ['tsx', 'const pick = () => <span>a</span>;'],
  ])('parses a lang="%s" script', async (lang, script) => {
    const messages = await lint(
      `<script setup lang="${lang}">\n${script}\n</script>\n\n<template>\n  <p>{{ pick }}</p>\n</template>\n`,
    );

    expect(messages.filter((message) => message.fatal)).toStrictEqual([]);
  });

  it('still parses plain JavaScript components', async () => {
    const messages = await lint(
      "<script setup>\nconst name = 'a';\n</script>\n\n<template>\n  <p>{{ name }}</p>\n</template>\n",
    );

    expect(messages.filter((message) => message.fatal)).toStrictEqual([]);
  });
});
