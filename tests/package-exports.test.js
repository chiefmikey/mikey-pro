/**
 * Every JavaScript entry point a package publishes must load. A broken one is
 * invisible here otherwise: `@mikey-pro/eslint-config-vue/legacy` used
 * `require` inside an ES module and threw on import for every consumer.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const configsDirectory = path.join(import.meta.dirname, '../configs');

const packageDirectories = [
  configsDirectory,
  ...readdirSync(configsDirectory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules')
    .map((entry) => path.join(configsDirectory, entry.name)),
];

const targetsOf = (value) =>
  typeof value === 'string' ? [value] : Object.values(value).flatMap(targetsOf);

const entryPoints = packageDirectories.flatMap((directory) => {
  const manifest = JSON.parse(
    readFileSync(path.join(directory, 'package.json'), 'utf8'),
  );
  const targets = targetsOf(manifest.exports ?? manifest.main ?? {});
  return [...new Set(targets)]
    .filter((target) => /\.[cm]?js$/u.test(target) && !target.includes('*'))
    .map((target) => [manifest.name, target, path.join(directory, target)]);
});

describe('published entry points', () => {
  // The first import of a config loads every plugin; do that under a hook's
  // limit. A failure is left for the test of that entry point to report.
  beforeAll(async () => {
    await Promise.allSettled(
      entryPoints.map((entry) => import(pathToFileURL(entry.at(-1)).href)),
    );
  }, 240_000);

  it('are found for every ESLint package', () => {
    const names = new Set(entryPoints.map(([name]) => name));

    expect([...names]).toStrictEqual(
      expect.arrayContaining([
        'mikey-pro',
        '@mikey-pro/eslint-config',
        '@mikey-pro/eslint-config-angular',
        '@mikey-pro/eslint-config-react',
        '@mikey-pro/eslint-config-svelte',
        '@mikey-pro/eslint-config-vue',
      ]),
    );
  });

  it.each(entryPoints)('%s %s loads', async (_name, _target, file) => {
    await expect(import(pathToFileURL(file).href)).resolves.toBeDefined();
  });
});
