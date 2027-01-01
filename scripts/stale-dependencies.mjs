// Names every dependency of a package that is installed below or outside the
// range it declares, the way Node would resolve it from that directory.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const semver = createRequire(import.meta.url)('semver');

const readManifest = (directory) =>
  JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'));

const installedVersion = (directory, name) => {
  const at = path.join(directory, 'node_modules', name);
  if (existsSync(path.join(at, 'package.json'))) {
    return readManifest(at).version;
  }
  const parent = path.dirname(directory);
  return parent === directory ? undefined : installedVersion(parent, name);
};

export const staleDependencies = (directory) =>
  Object.entries(readManifest(directory).dependencies)
    .filter(([, range]) => semver.validRange(range))
    .flatMap(([name, range]) => {
      const version = installedVersion(directory, name);
      return version && semver.satisfies(version, range)
        ? []
        : [`${name} ${version ?? 'missing'} (wants ${range})`];
    });
