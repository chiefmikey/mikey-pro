import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import { ESLint } from 'eslint';

import { CORE, warmUp } from './warm-up.js';

warmUp(CORE);

const rootDir = path.join(import.meta.dirname, '..');

const eslintConfigPkgs = [
  'eslint-config',
  'eslint-config-react',
  'eslint-config-vue',
  'eslint-config-svelte',
  'eslint-config-angular',
];

const allPublishablePkgs = [
  'mikey-pro',
  'eslint-config',
  'eslint-config-react',
  'eslint-config-vue',
  'eslint-config-svelte',
  'eslint-config-angular',
  'prettier-config',
  'stylelint-config',
  'ruff-config',
];

const frameworkConfigs = [
  'eslint-config-react',
  'eslint-config-vue',
  'eslint-config-svelte',
  'eslint-config-angular',
];

function getConfigPkgJsonPath(pkgName) {
  if (pkgName === 'mikey-pro') {
    return path.join(rootDir, 'configs', 'package.json');
  }
  return path.join(rootDir, 'configs', pkgName, 'package.json');
}

describe('Packaging & Publishing', () => {
  it('should not use import.meta.dirname to construct relative paths in published config files', () => {
    const filesToCheck = [
      path.join(rootDir, 'configs', 'eslint-config', 'overrides.js'),
      path.join(rootDir, 'configs', 'eslint-config', 'base-config.js'),
    ];

    for (const filePath of filesToCheck) {
      const content = readFileSync(filePath, 'utf8');

      // import.meta.dirname combined with ../ path traversal breaks when the
      // config is installed in node_modules — the relative path escapes the package
      const hasDirnameThenTraversal =
        /import\.meta\.dirname[^;]*\.\.\//u.test(content) ||
        /join\(import\.meta\.dirname[^)]*,\s*['"][^'"]*\.\.\//u.test(content);

      expect(
        hasDirnameThenTraversal,
        `${filePath} uses import.meta.dirname with ../ traversal`,
      ).toBe(false);
    }
  });

  it('should not have file: references in dependencies of publishable packages', () => {
    for (const pkgName of allPublishablePkgs) {
      const pkgJsonPath = getConfigPkgJsonPath(pkgName);
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));

      const deps = pkgJson.dependencies ?? {};
      const peerDeps = pkgJson.peerDependencies ?? {};

      const allDeps = { ...deps, ...peerDeps };

      for (const [name, version] of Object.entries(allDeps)) {
        expect(
          String(version).startsWith('file:'),
          `${pkgName}/package.json: dep "${name}" uses file: reference "${version}" — this breaks npm installs`,
        ).toBe(false);
      }
    }
  });

  it('should have prettier as a direct dependency of @mikey-pro/eslint-config', () => {
    // eslint-plugin-prettier uses synckit to run prettier in a worker thread.
    // If prettier is not installed, the synckit worker hangs indefinitely with
    // no error output, causing ESLint to freeze for all consumers.
    // prettier must be declared so npm installs it for consumers.
    const pkgJsonPath = path.join(
      rootDir,
      'configs',
      'eslint-config',
      'package.json',
    );
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
    const peers = pkgJson.peerDependencies ?? {};

    expect(
      peers.prettier,
      'prettier must be in @mikey-pro/eslint-config peerDependencies — ' +
        'eslint-plugin-prettier requires it via synckit worker and hangs if missing',
    ).toBeDefined();
  });

  it('should not use relative sibling package imports in framework configs', () => {
    for (const pkgName of frameworkConfigs) {
      const indexPath = path.join(rootDir, 'configs', pkgName, 'index.js');
      const content = readFileSync(indexPath, 'utf8');

      // Relative imports like ../eslint-config/ break when installed in node_modules
      // because the sibling package is not at that relative path
      const hasRelativeSiblingImport =
        content.includes("from '../eslint-config/") ||
        content.includes('from "../eslint-config/');

      expect(
        hasRelativeSiblingImport,
        `${pkgName}/index.js uses relative sibling import (../eslint-config/). Use mikey-pro/eslint/* instead.`,
      ).toBe(false);
    }
  });

  it('should import base config from mikey-pro (not @mikey-pro/eslint-config) in framework configs', () => {
    for (const pkgName of frameworkConfigs) {
      const indexPath = path.join(rootDir, 'configs', pkgName, 'index.js');
      const content = readFileSync(indexPath, 'utf8');

      // Framework configs should import from 'mikey-pro/eslint/*' not '@mikey-pro/eslint-config/*'
      const hasScopedImport =
        content.includes("from '@mikey-pro/eslint-config/") ||
        content.includes('from "@mikey-pro/eslint-config/');

      expect(
        hasScopedImport,
        `${pkgName}/index.js imports from @mikey-pro/eslint-config — should use mikey-pro/eslint/* instead.`,
      ).toBe(false);

      // Verify correct imports are present
      const hasMikeyProImport =
        content.includes("from 'mikey-pro/eslint/") ||
        content.includes('from "mikey-pro/eslint/');

      expect(
        hasMikeyProImport,
        `${pkgName}/index.js does not import from mikey-pro/eslint/* — missing base config imports.`,
      ).toBe(true);
    }
  });

  it('should only export recognized Prettier options', async () => {
    const { getSupportInfo } = await import('prettier');
    const prettierConfigPath = path.join(
      rootDir,
      'configs',
      'prettier-config',
      'index.js',
    );
    const { default: prettierConfig } = await import(prettierConfigPath);

    const supportInfo = await getSupportInfo();
    const validOptionNames = new Set(
      supportInfo.options.map((opt) => opt.name),
    );

    // These top-level keys are meta-keys, not Prettier formatting options
    const metaKeys = new Set(['overrides', 'plugins']);

    const optionKeys = Object.keys(prettierConfig).filter(
      (key) => !metaKeys.has(key),
    );

    for (const key of optionKeys) {
      expect(
        validOptionNames.has(key),
        `Prettier config key "${key}" is not a recognized Prettier option`,
      ).toBe(true);
    }
  });

  it('should have consistent versions across all packages', () => {
    const versions = allPublishablePkgs.map((pkgName) => {
      const pkgJsonPath = getConfigPkgJsonPath(pkgName);
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
      return { pkgName, version: pkgJson.version };
    });

    const firstVersion = versions[0].version;

    for (const { pkgName, version } of versions) {
      expect(
        version,
        `${pkgName} has version "${version}" but expected "${firstVersion}"`,
      ).toBe(firstVersion);
    }
  });

  it('should have correct eslint version in keywords', () => {
    for (const pkgName of eslintConfigPkgs) {
      const pkgJsonPath = getConfigPkgJsonPath(pkgName);
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
      const keywords = pkgJson.keywords ?? [];

      expect(
        keywords.includes('eslint-10'),
        `${pkgName}/package.json keywords should contain "eslint-10"`,
      ).toBe(true);

      expect(
        keywords.includes('eslint-9'),
        `${pkgName}/package.json keywords should NOT contain "eslint-9" (stale version reference)`,
      ).toBe(false);
    }
  });

  it('should not use detect for react version (ESLint 10 removed getFilename)', () => {
    const content = readFileSync(
      path.join(rootDir, 'configs', 'eslint-config-react', 'index.js'),
      'utf8',
    );
    expect(content).not.toContain("version: 'detect'");
    expect(content).not.toContain('version: "detect"');
  });

  it('should have compatible peer dependency eslint ranges for all plugins', async () => {
    // Plugins that haven't updated their peerDependencies for ESLint 10 yet
    // but are verified to work correctly at runtime.
    const knownExceptions = new Set([
      'eslint-plugin-import-x', // peer: ^8.57.0 || ^9.0.0 — works on ESLint 10
      'eslint-plugin-jest-dom', // peer: ^6.8.0 || ^7.0.0 || ^8.0.0 || ^9.0.0 — works on ESLint 10
      'eslint-plugin-promise', // peer: ^7.0.0 || ^8.0.0 || ^9.0.0 — works on ESLint 10
      'eslint-plugin-sonarjs', // peer: ^8.0.0 || ^9.0.0 — works on ESLint 10
    ]);

    // Load semver — it is a transitive dependency available in root node_modules
    const semver = await import('semver').then((m) => m.default || m);

    const eslintConfigPkgJson = JSON.parse(
      readFileSync(
        path.join(rootDir, 'configs', 'eslint-config', 'package.json'),
        'utf8',
      ),
    );

    // Collect the ESLint plugin dependencies to check
    const allDeps = Object.keys(eslintConfigPkgJson.dependencies ?? {});
    const pluginsToCheck = allDeps.filter(
      (dep) =>
        dep.startsWith('eslint-plugin-') ||
        dep.startsWith('@html-eslint/eslint-plugin') ||
        dep.startsWith('@typescript-eslint/eslint-plugin'),
    );

    // Determine the installed ESLint version — may be hoisted to root node_modules
    const eslintPkgJsonPathLocal = path.join(
      rootDir,
      'configs',
      'eslint-config',
      'node_modules',
      'eslint',
      'package.json',
    );
    const eslintPkgJsonPathRoot = path.join(
      rootDir,
      'node_modules',
      'eslint',
      'package.json',
    );
    const eslintPkgJsonPath = existsSync(eslintPkgJsonPathLocal)
      ? eslintPkgJsonPathLocal
      : eslintPkgJsonPathRoot;
    const eslintVersion = JSON.parse(
      readFileSync(eslintPkgJsonPath, 'utf8'),
    ).version;

    const pluginNodeModulesDir = path.join(
      rootDir,
      'configs',
      'eslint-config',
      'node_modules',
    );

    for (const pluginName of pluginsToCheck) {
      const pluginPkgJsonPath = path.join(
        pluginNodeModulesDir,
        pluginName,
        'package.json',
      );

      // A plugin not found locally may be hoisted to root node_modules, and one
      // without an eslint peer dep has nothing to check.
      const peerEslintRange = existsSync(pluginPkgJsonPath)
        ? JSON.parse(readFileSync(pluginPkgJsonPath, 'utf8')).peerDependencies
            ?.eslint
        : undefined;

      if (peerEslintRange) {
        const satisfies = semver.satisfies(eslintVersion, peerEslintRange);

        if (!satisfies && knownExceptions.has(pluginName)) {
          // Known mismatch — log for visibility but do not fail
          console.warn(
            `[peer dep warning] ${pluginName} declares eslint peer "${peerEslintRange}" ` +
              `but ESLint ${eslintVersion} is installed. ` +
              `This plugin is a known exception and works correctly at runtime.`,
          );
        } else {
          expect(
            satisfies,
            `${pluginName} peer dep "eslint": "${peerEslintRange}" is not satisfied by installed ESLint ${eslintVersion}`,
          ).toBe(true);
        }
      }
    }
  });

  it('should allow inline disable comments (noInlineConfig is false)', async () => {
    // noInlineConfig is intentionally set to false to allow targeted eslint-disable
    // comments for genuine edge cases. This test verifies that inline disable
    // comments ARE respected (suppress rules as intended).
    const eslint = new ESLint({
      overrideConfigFile: path.join(
        rootDir,
        'configs',
        'eslint-config',
        'index.js',
      ),
    });

    const results = await eslint.lintText(
      '/* eslint-disable no-var */\nvar x = 1;\nexport default x;\n',
      { filePath: 'test-noinline.js' },
    );

    // With noInlineConfig: false, the disable comment works, so no-var should NOT fire
    const noVarMessages = results[0].messages.filter(
      (m) => m.ruleId === 'no-var',
    );
    expect(noVarMessages.length).toBe(0);
  });

  it('should have prettier as a direct dependency of mikey-pro', () => {
    const pkgJson = JSON.parse(
      readFileSync(getConfigPkgJsonPath('mikey-pro'), 'utf8'),
    );
    const peers = pkgJson.peerDependencies ?? {};

    expect(
      peers.prettier,
      'prettier must be in mikey-pro peerDependencies — eslint-plugin-prettier requires it',
    ).toBeDefined();
  });

  it('should include all required config files in mikey-pro files array', () => {
    const pkgJson = JSON.parse(
      readFileSync(getConfigPkgJsonPath('mikey-pro'), 'utf8'),
    );
    const files = pkgJson.files ?? [];

    const requiredFiles = [
      'index.js',
      'eslint-config/index.js',
      'eslint-config/base-config.js',
      'eslint-config/overrides.js',
      'eslint-config/fileTypeOverrides.js',
      'eslint-config/jest-global-package.js',
      'prettier-config/index.js',
      'stylelint-config/index.js',
    ];

    for (const required of requiredFiles) {
      expect(
        files.includes(required),
        `mikey-pro files array missing "${required}"`,
      ).toBe(true);
    }
  });

  it('should have exports map entries that resolve to existing files in mikey-pro', () => {
    const pkgJsonPath = getConfigPkgJsonPath('mikey-pro');
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, 'utf8'));
    const configsDir = path.join(rootDir, 'configs');

    for (const [exportPath, mapping] of Object.entries(pkgJson.exports)) {
      const target = typeof mapping === 'string' ? mapping : mapping.import;

      expect(
        existsSync(path.join(configsDir, target)),
        `mikey-pro exports "${exportPath}" → "${target}" but the file does not exist`,
      ).toBe(true);
    }
  });

  // Every release of these pulls a domutils with high-severity advisories, so
  // configs/stylelint-config carries its own copy of postcss-html
  it.each(allPublishablePkgs)('%s depends on no postcss-html', (pkg) => {
    const manifest = JSON.parse(
      readFileSync(getConfigPkgJsonPath(pkg), 'utf8'),
    );
    const declared = Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    });

    expect(
      declared.filter((name) =>
        [
          'postcss-html',
          'stylelint-config-html',
          'stylelint-config-recommended-vue',
        ].includes(name),
      ),
    ).toStrictEqual([]);
  });

  it.each(['mikey-pro', 'stylelint-config'])(
    '%s holds domutils at a release without advisories',
    (pkg) => {
      const manifest = JSON.parse(
        readFileSync(getConfigPkgJsonPath(pkg), 'utf8'),
      );

      expect(manifest.dependencies.domutils).toBe('^4.1.0');
      expect(manifest.dependencies.htmlparser2).toBe('^12.0.0');
    },
  );

  // A published `mikey-pro` installed inside a framework package shadows this
  // repo's, and every framework test then passes or fails on the last release.
  it.each(['angular', 'react', 'svelte', 'vue'])(
    "resolves the %s config's base package to this repo",
    (framework) => {
      const from = createRequire(
        path.join(rootDir, 'configs', `eslint-config-${framework}`, 'index.js'),
      );
      const base = realpathSync(
        from.resolve('mikey-pro/eslint/base-config.js'),
      );

      expect(base).toBe(
        realpathSync(
          path.join(rootDir, 'configs/eslint-config/base-config.js'),
        ),
      );
    },
  );
});
