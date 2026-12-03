import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from '@jest/globals';
import { ESLint } from 'eslint';

const rootDir = join(import.meta.dirname, '..');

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

function getConfigPackageJsonPath(packageName) {
  if (packageName === 'mikey-pro') {
    return join(rootDir, 'configs', 'package.json');
  }
  return join(rootDir, 'configs', packageName, 'package.json');
}

describe('Packaging & Publishing', () => {
  it('should not use import.meta.dirname to construct relative paths in published config files', () => {
    const filesToCheck = [
      join(rootDir, 'configs', 'eslint-config', 'overrides.js'),
      join(rootDir, 'configs', 'eslint-config', 'base-config.js'),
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
    for (const packageName of allPublishablePkgs) {
      const packageJsonPath = getConfigPackageJsonPath(packageName);
      const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));

      const deps = packageJson.dependencies ?? {};
      const peerDeps = packageJson.peerDependencies ?? {};

      const allDeps = { ...deps, ...peerDeps };

      for (const [name, version] of Object.entries(allDeps)) {
        expect(
          String(version).startsWith('file:'),
          `${packageName}/package.json: dep "${name}" uses file: reference "${version}" — this breaks npm installs`,
        ).toBe(false);
      }
    }
  });

  it('should have prettier as a direct dependency of @mikey-pro/eslint-config', () => {
    // eslint-plugin-prettier uses synckit to run prettier in a worker thread.
    // If prettier is not installed, the synckit worker hangs indefinitely with
    // no error output, causing ESLint to freeze for all consumers.
    // prettier must be declared so npm installs it for consumers.
    const packageJsonPath = join(
      rootDir,
      'configs',
      'eslint-config',
      'package.json',
    );
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const peers = packageJson.peerDependencies ?? {};

    expect(
      peers.prettier,
      'prettier must be in @mikey-pro/eslint-config peerDependencies — ' +
        'eslint-plugin-prettier requires it via synckit worker and hangs if missing',
    ).toBeDefined();
  });

  it('should not use relative sibling package imports in framework configs', () => {
    for (const packageName of frameworkConfigs) {
      const indexPath = join(rootDir, 'configs', packageName, 'index.js');
      const content = readFileSync(indexPath, 'utf8');

      // Relative imports like ../eslint-config/ break when installed in node_modules
      // because the sibling package is not at that relative path
      const hasRelativeSiblingImport =
        content.includes("from '../eslint-config/") ||
        content.includes('from "../eslint-config/');

      expect(
        hasRelativeSiblingImport,
        `${packageName}/index.js uses relative sibling import (../eslint-config/). Use mikey-pro/eslint/* instead.`,
      ).toBe(false);
    }
  });

  it('should import base config from mikey-pro (not @mikey-pro/eslint-config) in framework configs', () => {
    for (const packageName of frameworkConfigs) {
      const indexPath = join(rootDir, 'configs', packageName, 'index.js');
      const content = readFileSync(indexPath, 'utf8');

      // Framework configs should import from 'mikey-pro/eslint/*' not '@mikey-pro/eslint-config/*'
      const hasScopedImport =
        content.includes("from '@mikey-pro/eslint-config/") ||
        content.includes('from "@mikey-pro/eslint-config/');

      expect(
        hasScopedImport,
        `${packageName}/index.js imports from @mikey-pro/eslint-config — should use mikey-pro/eslint/* instead.`,
      ).toBe(false);

      // Verify correct imports are present
      const hasMikeyProImport =
        content.includes("from 'mikey-pro/eslint/") ||
        content.includes('from "mikey-pro/eslint/');

      expect(
        hasMikeyProImport,
        `${packageName}/index.js does not import from mikey-pro/eslint/* — missing base config imports.`,
      ).toBe(true);
    }
  });

  it('should only export recognized Prettier options', async () => {
    const { getSupportInfo } = await import('prettier');
    const prettierConfigPath = join(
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

    for (const key of Object.keys(prettierConfig)) {
      if (metaKeys.has(key)) {
        continue;
      }

      expect(
        validOptionNames.has(key),
        `Prettier config key "${key}" is not a recognized Prettier option`,
      ).toBe(true);
    }
  });

  it('should have consistent versions across all packages', () => {
    const versions = allPublishablePkgs.map((packageName) => {
      const packageJsonPath = getConfigPackageJsonPath(packageName);
      const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
      return { pkgName: packageName, version: packageJson.version };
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
    for (const packageName of eslintConfigPkgs) {
      const packageJsonPath = getConfigPackageJsonPath(packageName);
      const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
      const keywords = packageJson.keywords ?? [];

      expect(
        keywords.includes('eslint-10'),
        `${packageName}/package.json keywords should contain "eslint-10"`,
      ).toBe(true);

      expect(
        keywords.includes('eslint-9'),
        `${packageName}/package.json keywords should NOT contain "eslint-9" (stale version reference)`,
      ).toBe(false);
    }
  });

  it('should not use detect for react version (ESLint 10 removed getFilename)', () => {
    const content = readFileSync(
      join(rootDir, 'configs', 'eslint-config-react', 'index.js'),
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

    const eslintConfigPackageJson = JSON.parse(
      readFileSync(
        join(rootDir, 'configs', 'eslint-config', 'package.json'),
        'utf8',
      ),
    );

    // Collect the ESLint plugin dependencies to check
    const allDeps = Object.keys(eslintConfigPackageJson.dependencies ?? {});
    const pluginsToCheck = allDeps.filter(
      (dep) =>
        dep.startsWith('eslint-plugin-') ||
        dep.startsWith('@html-eslint/eslint-plugin') ||
        dep.startsWith('@typescript-eslint/eslint-plugin'),
    );

    // Determine the installed ESLint version — may be hoisted to root node_modules
    const eslintPackageJsonPathLocal = join(
      rootDir,
      'configs',
      'eslint-config',
      'node_modules',
      'eslint',
      'package.json',
    );
    const eslintPackageJsonPathRoot = join(
      rootDir,
      'node_modules',
      'eslint',
      'package.json',
    );
    const eslintPackageJsonPath = existsSync(eslintPackageJsonPathLocal)
      ? eslintPackageJsonPathLocal
      : eslintPackageJsonPathRoot;
    const eslintVersion = JSON.parse(
      readFileSync(eslintPackageJsonPath, 'utf8'),
    ).version;

    const pluginNodeModulesDir = join(
      rootDir,
      'configs',
      'eslint-config',
      'node_modules',
    );

    for (const pluginName of pluginsToCheck) {
      const pluginPackageJsonPath = join(
        pluginNodeModulesDir,
        pluginName,
        'package.json',
      );

      if (!existsSync(pluginPackageJsonPath)) {
        // Plugin may be hoisted to root node_modules; skip if not found locally
        continue;
      }

      const pluginPackageJson = JSON.parse(
        readFileSync(pluginPackageJsonPath, 'utf8'),
      );
      const peerEslintRange = pluginPackageJson.peerDependencies?.eslint;

      if (!peerEslintRange) {
        // No ESLint peer dep declared — nothing to check
        continue;
      }

      const satisfies = semver.satisfies(eslintVersion, peerEslintRange);

      if (!satisfies && knownExceptions.has(pluginName)) {
        // Known mismatch — log for visibility but do not fail
        console.warn(
          `[peer dep warning] ${pluginName} declares eslint peer "${peerEslintRange}" ` +
            `but ESLint ${eslintVersion} is installed. ` +
            `This plugin is a known exception and works correctly at runtime.`,
        );
        continue;
      }

      expect(
        satisfies,
        `${pluginName} peer dep "eslint": "${peerEslintRange}" is not satisfied by installed ESLint ${eslintVersion}`,
      ).toBe(true);
    }
  });

  it('should allow inline disable comments (noInlineConfig is false)', async () => {
    // noInlineConfig is intentionally set to false to allow targeted eslint-disable
    // comments for genuine edge cases. This test verifies that inline disable
    // comments ARE respected (suppress rules as intended).
    const eslint = new ESLint({
      overrideConfigFile: join(rootDir, 'configs', 'eslint-config', 'index.js'),
    });

    const results = await eslint.lintText(
      '/* eslint-disable no-var */\nvar x = 1;\nexport default x;\n',
      { filePath: 'test-noinline.js' },
    );

    // With noInlineConfig: false, the disable comment works, so no-var should NOT fire
    const noVariableMessages = results[0].messages.filter(
      (m) => m.ruleId === 'no-var',
    );

    expect(noVariableMessages.length).toBe(0);
  });

  it('should have prettier as a direct dependency of mikey-pro', () => {
    const packageJson = JSON.parse(
      readFileSync(getConfigPackageJsonPath('mikey-pro'), 'utf8'),
    );
    const peers = packageJson.peerDependencies ?? {};

    expect(
      peers.prettier,
      'prettier must be in mikey-pro peerDependencies — eslint-plugin-prettier requires it',
    ).toBeDefined();
  });

  it('should include all required config files in mikey-pro files array', () => {
    const packageJson = JSON.parse(
      readFileSync(getConfigPackageJsonPath('mikey-pro'), 'utf8'),
    );
    const files = packageJson.files ?? [];

    const requiredFiles = [
      'index.js',
      'eslint-config/index.js',
      'eslint-config/base-config.js',
      'eslint-config/overrides.js',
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
    const packageJsonPath = getConfigPackageJsonPath('mikey-pro');
    const packageJson = JSON.parse(readFileSync(packageJsonPath, 'utf8'));
    const configsDir = join(rootDir, 'configs');

    for (const [exportPath, mapping] of Object.entries(packageJson.exports)) {
      const target = typeof mapping === 'string' ? mapping : mapping.import;

      expect(
        existsSync(join(configsDir, target)),
        `mikey-pro exports "${exportPath}" → "${target}" but the file does not exist`,
      ).toBe(true);
    }
  });
});
