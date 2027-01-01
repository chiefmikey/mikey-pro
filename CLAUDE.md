# Project CLAUDE.md - Mikey Pro

## Project Overview

Mikey Pro is an AI agent code quality guardrails suite — ESLint 10 flat config, Ruff config for Python, Prettier config, and Stylelint config. Designed to make Claude and other AI coding agents write better, safer, more maintainable code. The unscoped `mikey-pro` npm package is the unified base (ESLint + Prettier + Stylelint). Framework variants (`@mikey-pro/eslint-config-react`, `-vue`, `-svelte`, `-angular`) depend on `mikey-pro` transitively. Python guardrails are in `@mikey-pro/ruff-config` (npm) / `mikey-pro-ruff-config` (PyPI).

## Tech Stack

- **Language:** JavaScript (ESM modules, `"type": "module"`)
- **Runtime:** Node.js ^22.18 || >=24
- **Package Manager:** npm (`.npmrc` has `package-lock=false` for sub-packages)
- **Testing:** Vitest (v4) with V8 coverage
- **Linting:** ESLint 10 flat config (self-hosted — uses its own config)
- **Python Linting:** Ruff via `@mikey-pro/ruff-config` (also published to PyPI as `mikey-pro-ruff-config`)
- **Formatting:** Prettier via `@mikey-pro/prettier-config`
- **CSS Linting:** Stylelint via `@mikey-pro/stylelint-config`
- **CI/CD:** none runs. GitHub Actions is switched off for this repo, so `.github/workflows/` is inert. The gate before a merge is the full local suite (serial), and releases run from a maintainer machine.
- **TypeScript:** tsconfig for type checking (ES2022 target, strict mode), but source is plain JS

## Architecture

```text
configs/                  # Published packages (each has own package.json + node_modules)
  eslint-config/          # @mikey-pro/eslint-config — core ESLint 10 flat config (25+ plugins)
  eslint-config-react/    # @mikey-pro/eslint-config-react — extends core + React rules
  eslint-config-vue/      # @mikey-pro/eslint-config-vue — extends core + Vue rules
  eslint-config-svelte/   # @mikey-pro/eslint-config-svelte — extends core + Svelte rules
  eslint-config-angular/  # @mikey-pro/eslint-config-angular — extends core + Angular rules
  prettier-config/        # @mikey-pro/prettier-config
  stylelint-config/       # @mikey-pro/stylelint-config
  ruff-config/            # @mikey-pro/ruff-config + mikey-pro-ruff-config (PyPI) — Python guardrails
  index.js                # mikey-pro entry point — re-exports ESLint flat config from eslint-config/
  package.json            # mikey-pro unified base package (ESLint + Prettier + Stylelint)
tests/                    # Vitest test suite (56 files, 993 tests)
  autofix.test.js         # Autofix safety — dangerous autofix patterns don't break code
  configs.test.js         # Config package structure / exports
  consumer-simulation.test.js # Simulated downstream consumer usage
  file-types.test.js      # File type handling tests
  formatting.test.js      # Prettier formatting + prettier/prettier parser resolution per file type
  framework-violations.test.js # Framework (React/Vue/Svelte/Angular) rule violations
  install-run.test.js     # Installation/runtime tests
  integration.test.js     # Integration tests
  linting.test.js         # Linting behavior tests
  packaging.test.js       # Package publishing / packaging checks
  plugin-integrity.test.js # Plugin registration & config structure tests
  rules.test.js           # Rule presence / behavior tests
  test-file-globs.test.js # Test-file glob recognition regression guard (import-x/no-extraneous-dependencies, jestJs/jestTs)
  violations.test.js      # Rule violation detection tests
  stylelint-and-comment-rules.test.js # Stylelint config validity (unknown rules, patterns) + triple-slash spaced-comment guard
test-files/               # Sample files for testing linting rules
scripts/                  # Release & CI utilities
  bump-version.js         # Version bumping across all packages
  generate-release-notes.js
  ci-local.sh             # Local CI runner
theme/                    # @mikey-pro/theme package (separate)
.github/workflows/        # CI: ci.yml, code-quality.yml, security.yml, release.yml, auto-merge.yml
```

## Commands

```bash
npm test                  # Run Vitest test suite
npm run test:watch        # Vitest in watch mode
npm run test:coverage     # Vitest with V8 coverage
npm run test:validate     # Run validation checks (node tests/validate-all.js)
npm run eslint            # Lint all files with project's own config
npm run fix               # Auto-fix linting issues across all files
npm run npm:install       # Install dependencies in all sub-packages
npm run ncu               # Check for dependency updates across all packages
npm run publish:all       # Publish all packages to npm
npm run publish:eslint    # Publish just @mikey-pro/eslint-config
npm run release:bump      # Bump version across all packages
npm run release:notes     # Generate release notes
npm run ci:local          # Run CI checks locally
```

## Conventions

- **ESM only** — all files use `import`/`export`, `"type": "module"` everywhere
- **Named exports** from config modules (e.g., `{ baseConfig }`, `{ baseOverrides }`)
- **Default exports** for the final assembled config arrays (e.g., `export default [...]`)
- **Config files** are arrays of flat config objects (ESLint 10 pattern)
- **Framework configs** extend the base config by spreading its array and adding framework-specific entries
- **Tests** use Vitest's `describe`/`it`/`expect`, with `globals: true` in vitest config
- **Test files** use `import.meta.dirname` / `import.meta.filename` for path resolution
- **Commit style:** conventional commits — `feat:`, `fix:`, `chore:`, `ci:`, `refactor:`, `test:`, `docs:`
- **Version:** all packages share a single version (currently 10.4.2), bumped together via `scripts/bump-version.js`
- **Publishing:** `mikey-pro` (unified base) published first, then framework configs and other scoped packages; ruff-config also published to PyPI
- **Framework config imports:** framework configs import base components from `mikey-pro/eslint/base-config.js` and `mikey-pro/eslint/overrides.js` (NOT from `@mikey-pro/eslint-config/*`)
- **Single source of truth:** all ESLint rules live in `base-config.js` (no separate rules.js)
- **noInlineConfig:** `false` — allows targeted `// eslint-disable` for genuine edge cases

## Hardcoded Versions to Watch

These values are hardcoded and must be bumped when new major versions release:

- **React version** in `eslint-config-react/index.js` `settings.react.version: '19'` — update when React 20 releases. Cannot use `'detect'` because `eslint-plugin-react` 7.x uses `context.getFilename()` which was removed in ESLint 10; detection crashes multiple rules.
- **Python target** in `ruff-config/ruff.toml` `target-version = "py312"` — update when targeting newer Python versions
- **Node.js version** in `base-config.js` `n/no-unsupported-features/es-syntax` `version: '>=22.18.0'` — update when minimum Node version changes
- **Stylelint line** — `mikey-pro` and `@mikey-pro/stylelint-config` peer `stylelint ^17` and pin `stylelint-config-recommended ^18`. stylelint 18, `stylelint-config-standard` 41 and `-recommended` 19 are not adopted; move them together and on purpose.
- **`stylelint-config/postcss-html/` is our copy of postcss-html 1.8.1** (ESM, htmlparser2 12): released versions pull a vulnerable domutils. `vue.js` replaces the html and vue presets, which peer it. Drop the copy once a release uses htmlparser2 11 or newer.

## Dangerous Autofix Patterns (Resolved)

These rules were disabled in 10.3.0 because their autofix breaks code. If re-enabling, always test thoroughly:

- **`@typescript-eslint/promise-function-async`** — adds `async` to React `render()` methods (silent empty components) and `.map()` callbacks
- **`unicorn/prefer-query-selector`** — changes `getElementById` return type from `HTMLElement` to `Element`, breaking `.focus()`, `.dataset`
- **`unicorn/no-array-for-each`** — autofix on `Map.forEach()` creates broken destructuring
- **`unicorn/prefer-at`** — `.at()` doesn't exist on `NodeListOf`, `SpeechRecognitionResultList`
- **`unicorn/prefer-spread`** — spread doesn't work on all iterable/array-like types
- **`import-x/consistent-type-specifier-style`** — autofix conflicts with `@typescript-eslint/consistent-type-imports`, creates invalid `import X, type { Y }` syntax
- **`unicorn/no-null`** — null is fundamental to React refs, state, DOM APIs, JSON
- **`jest/prefer-importing-jest-globals`** — its autofix always imports from `'@jest/globals'` whatever `settings.jest.globalPackage` says, so on Vitest-globals repos it injects a broken import and on plain-`jest` repos an undeclared one. `overrides.js` turns it on only when the project declares `@jest/globals` (`detectJestGlobals().declaresJestGlobals`), after the `flat/all` spread.
- **`unicorn/prefer-import-meta-properties`, `unicorn/prefer-json-parse-buffer`** — ask for code that does not type-check (`import.meta.dirname` in types that declare only `url`; `JSON.parse(buffer)`). Off.
- **`no-else-return`** — next to `prettier/prettier` on a one-line `if/else` the combined fix does not parse. Off.
- **`unicorn/number-literal-case`** — flips hex literals back and forth with prettier. Off.
- **Rules whose fix ignores types** (`new Array(n)` to `Array.from` gives `unknown[]`, static class to object, `appendChild` to `append`, and more) stay on but only report in files a type checker reads: TypeScript, Vue, Svelte, `// @ts-check`. The list is `typeSafeFixes.js`; plain JavaScript keeps the fixes.

- **`perfectionist/sort-named-imports` and `sort-destructure-keys`** — off. `simple-import-sort` and `perfectionist/sort-objects` order the same names differently, so the two fixes undid each other until ESLint gave up and left the file unformatted. One rule per list of names.

**A reformat shares its pass with no other fix.** `eslint-plugin-prettier` reports each edit on its own, and ESLint applies whatever does not overlap, so `--fix` wrote files that did not parse two ways: half a reformat, and a trailing comma beside `unicorn/prefer-single-call` writing its own. `wholeFormatting.js` joins the edits into one fix ranging over the whole file; do not narrow that range or split it by line or statement. `tests/whole-formatting.test.js` guards it.

A new fixable rule or plugin upgrade is judged by `tests/autofix.test.js`: it runs `--fix` over `tests/typed-autofix-cases.js` and type-checks the result. Add a sample for any fix that breaks types. Before releasing one, `node scripts/fix-replay.mjs <repo>...` replays the fix over real projects without writing and names every file it would stop from parsing, plus every file it could not lint. It refuses an install older than the declared ranges.

**A broken fix can come from an old plugin a range still allows.** `eslint-plugin-import-x` below 4.20.4 (`no-duplicates` writes `import A, type { B }`) and `eslint-plugin-jest` below 29.18.2 (`prefer-spy-on` leaves a stray `(` on a cast) are floored out; `tests/fix-plugin-floors.test.js`. When a fix breaks on one machine only, compare plugin versions first and raise the floor.

## Common Mistakes to Avoid

- **Don't confuse the two package.json files** — root `package.json` is for development; `configs/package.json` is the publishable `mikey-pro` unified base package
- **Framework configs depend on `mikey-pro`** not `@mikey-pro/eslint-config` — imports use `mikey-pro/eslint/*` subpath exports
- **Sub-packages have their own node_modules** — each config in `configs/` manages its own dependencies separately. `npm run npm:install` handles all of them
- **The project lints itself** — `eslint.config.js` at root imports from `./configs/eslint-config/index.js` directly (not the published package), so changes to the config are immediately reflected when linting
- **`eslint-plugin-react` doesn't fully support ESLint 10** — version detection (`react.version: 'detect'`) crashes rules. Hardcode the React version instead.
- **The React preset must peer `eslint ^10`** — its plugins peer ESLint up to 9, so up to 10.4.0 `npm install @mikey-pro/eslint-config-react eslint` put ESLint 9 at the root and 10 only nested, with no error. Documented installs say `eslint@^10`. `tests/engines-floor.test.js` checks the root major; `scripts/pickup-sweep.mjs` names a repo on an older one.
- **`eslint-import-resolver-typescript` is required** — without it, the TypeScript resolver config in `overrides.js` is dead code and all import-x rules produce false positives
- **The Node floor is what a consumer's fresh install gets** — `^22.18 || >=24` because eslint and stylelint pull in `hookified` and `hashery`, which need 22.18. `tests/engines-floor.test.js` resolves each documented install on its own, peers checked (`--legacy-peer-deps=false`, or `npm test` hands down this repo's setting). A pin of ours protects consumers only for a package we import; under eslint or stylelint theirs nests beside it. Raise the floor on purpose, with the reason, never just to pass.
- **Spread `all` presets only through `onlyKnown()`** — `unicorn`, `@typescript-eslint` and `jest` rules an upstream release adds stay off until listed in `configs/eslint-config/knownRules.js`; up to 10.3.26 a new upstream rule (`require-types-exports`, typescript-eslint 8.78) turned consumers red with no mikey-pro release. Update the plugins before a release, then decide each rule `tests/known-rules.test.js` names (check its autofix against the list above).
- **Publishing order matters** — `mikey-pro` (unified base) must publish first since framework configs depend on it transitively. Use `npm run publish:all` or publish in order: mikey-pro, eslint-config, then framework configs.
- **`prettier/prettier` needs an explicit parser per file type** — the rule does NOT infer the parser from the file extension. `base-config.js` sets `parser: 'babel'`, so every non-JS file type needs an override in `overrides.js` or it fails with a `Parsing error` _warning_ — which still exits 0, so formatting goes silently unenforced. This is exactly how the TS `import type` breakage in 10.3.4 and earlier went unnoticed. `tests/formatting.test.js` guards the resolution table.
- **Consumer shims use `mikey-pro` subpaths, not the standalone scoped packages** — `mikey-pro/eslint`, `mikey-pro/prettier`, `mikey-pro/stylelint`. `@mikey-pro/prettier-config` and `@mikey-pro/stylelint-config` are separate publishes for single-tool consumers; the documented install command does not pull them in, so a shim importing them fails with `ERR_MODULE_NOT_FOUND`. Keep README, `configs/README.md`, and `~/.claude/rules/mikey-pro.md` consistent on this.
- **Test-file globs must cover the full extension matrix, not just `.js`/`.ts`** — the `import-x/no-extraneous-dependencies` devDependencies allowlist in `base-config.js` and the `jestJs`/`jestTs` `files` globs in `overrides.js` all key off test-file patterns. Before 10.3.6 they omitted `tsx`, so every React component test (`*.test.tsx`) importing `@testing-library/react` or `vitest` hit a false-positive error in consumer projects. Use `{test,spec}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}` plus `__tests__`/`__mocks__`/setup-file patterns and Cypress `*.cy.*` specs (the `cypressConfig` override already treats them as tests, so the allowlist must too). Also claimed (allowlist only, no jest rules): `*.e2e.*`, `*.test-d.{ts,tsx,mts,cts}`, and anything under `.storybook/` — the latter needs the dot-dir named explicitly (`**/.storybook/**`) because import-x's minimatch has no `dot: true`, so `**` never crosses dot-directories. The allowlist must stay narrow enough that a NON-test `.tsx` importing a devDependency still errors — `tests/test-file-globs.test.js` guards both directions.
- **Test-framework detection is per file, not per root package.json** — `jestGlobalsFor` / `testingLibraryFor` answer for the linted file's directory (nearest declaring `package.json`, else workspace members), in function-matched blocks (`workspaceJestOverrides`). `jestJs`/`jestTs` still follow cwd, so keep those blocks after them. `tests/per-file-detection.test.js` and `tests/monorepo-detection.test.js` guard it.
- **New TS extensions must be added in three places** — `base-config.js` `files` glob, the `ts` override `files` in `overrides.js`, and `settings['import-x/parsers']`. Miss the base glob and the file is not linted at all (silent, no error).

- **Stylelint rule names and patterns are easy to get silently wrong** — `custom-property-pattern` matches the name WITHOUT the leading `--`; plugin rules must use their namespaced name (`scale-unlimited/declaration-strict-value`, bare name = "Unknown rule" on every stylesheet); stylelint 16 removed formatting rules like `media-query-list-comma-newline-after`. `tests/stylelint-and-comment-rules.test.js` lints real CSS through the config to catch this.
- **`import-x/order` and `simple-import-sort/imports` are both on and must agree** — simple-import-sort owns ordering within a group, import-x/order only enforces group boundaries (explicit `groups`, `@/`/`~/` aliases as `internal` before a merged parent/sibling/index group, no `alphabetize`, no `@*` pathGroup). Reintroducing any of those makes `--fix` ping-pong. `tests/import-order-agreement.test.js` guards it.
- **YAML lint must agree with Prettier and with CI workflow idioms** — `yml/quotes` prefers single quotes because the shared Prettier config sets `singleQuote: true` and the pre-commit formatter rewrites YAML (a `double` preference makes every quoted string a warning the formatter re-creates). `yml/no-empty-mapping-value` is off for `.github/workflows/*` and `.gitea/workflows/*` (`yamlWorkflows` override) because a bare `workflow_dispatch:` is the documented trigger form. `@typescript-eslint/strict-void-return` (new in `configs.all` at typescript-eslint 8.56) is off: it flags `http.createServer(app.callback())` style code. `tests/yaml-workflow-rules.test.js` guards all three.
- **Web pages need their own stylelint syntax and rule set** — the commit gate sends `.html` to stylelint, and without `customSyntax` the whole page is parsed as CSS. Pages use `htmlSyntax.js` (postcss-html; a template it cannot read is left alone) and get correctness plus hard-coded value rules only, because the house style put 48,000 findings on 2,407 real pages. Override `files` globs must start with `/**/`: stylelint resolves relative ones from the config's folder under `node_modules`. The strict colour rule skips keyword-only properties (`color-scheme`, `*-color-adjust`). `tests/stylelint-pages.test.js` guards it.
- **npm's files are formatted the way npm writes them** — `package.json`, `package-lock.json`, `npm-shrinkwrap.json` (and `composer.json`) use `json-stringify`, set after the `*.json` override in `prettier-config/index.js` and on the `packageJson` ESLint block. The `json` parser joins short arrays, which the next `npm install` spreads again; up to 10.4.1 no formatting of either file survived. Keep the `*.json` override for the rest (without it `tsconfig.json` gets trailing commas). `tests/package-files-formatting.test.js` guards it with files npm writes.
- **`spaced-comment` needs `markers: ['/']`** — otherwise its autofix turns TS triple-slash directives (`/// <reference ... />`) into `// / <reference ...`.
- **Jest file names are not only Jest's** — Playwright specs and `node:test` files match the same globs, so `skipOtherRunners` (`testRules.js`) silences every jest rule in a file that loads one at top level. `bun:test` files are skipped too, and `no-floating-promises` allows `node:test` calls. `tests/playwright-specs.test.js` and `tests/node-test-runner.test.js` guard it.
- **Vitest projects get the jest plugin's correctness rules only** — `testRules.js` (imported by `overrides.js`) turns off every `flat/all` jest rule except an explicit keep-list (`VITEST_KEPT_JEST_RULES`) when `globalPackage` is `vitest`, and sets `jest/valid-expect` `maxArgs: 2` for Vitest's `expect(value, message)`. Without it, one real Vitest repo went from 36 to 18,604 errors (padding, hook and assertion-count style rules). Jest projects keep the full set. `tests/jest-global-package.test.js` guards both directions.
- **Test files get Testing Library and jest-dom correctness rules only** — `testingLibraryRules` / `jestDomRules` in `testRules.js` keep `await-async-queries`, `await-async-utils`, `no-await-sync-queries`, `no-dom-import`, `no-unnecessary-act` and `no-wait-for-multiple-assertions`; every `jest-dom/prefer-*` and the rest of the testing-library set are off (style, and `no-manual-cleanup` is wrong when auto-cleanup is not active). Since `.tsx` joined the test globs in 10.3.6 the full sets put 548 errors on a repo that had 36 and 54 on one that had 0. For Vitest projects `jest/no-standalone-expect` (does not know `it.skipIf`, flags `afterEach` guards) and `jest/valid-describe-callback` (rejects `describe(name, { timeout }, fn)`) are also off. `tests/testingLibraryCorrectnessRules.test.js` guards both directions.
- **Stylesheets need `stylesheetParser` in their override** — ESLint's default parser reads CSS/SCSS/Less as JavaScript, so up to 10.3.20 every stylesheet in every consumer failed with a fatal parsing error and `prettier/prettier` never ran on it. The old file-type tests missed it because they linted `test-files/` through this repo's own `eslint.config.js`, which ignores that folder. `tests/file-types.test.js` now lints samples through the shipped config; a new file type gets a row there.
- **`@typescript-eslint/non-nullable-type-assertion-style` stays off** — it demands the `!` that `no-non-null-assertion` forbids, so no form of the line passes. `tests/rules.test.js` guards it.
- **Testing Library's "aggressive reporting" is off in projects that declare no `@testing-library/*`** (`testingLibrarySettingsFor`; `null`, not `''`, switches it back on) — otherwise react-dom's `root.render()` inside `act()` is reported as a Testing Library call. Projects that declare it keep the default, so wrappers such as `./test-utils` are still checked.
- **Flat config has no `env`; test globals are declared by name** — `globals: { jest: true }` declares one global called `jest`, so up to 10.3.20 every unimported `describe`/`it`/`expect` was a `no-undef` error. The test overrides use `testGlobals` (Jest and Vitest sets together) from `testRules.js`. `tests/jest-global-package.test.js` guards it.
- **Tool config files are on the devDependencies allowlist by name** — `eslint.config.*`, `prettier.config.*`, bundler configs and `esbuild.mjs` run at build time. Keep the list explicit, not `*.config.*`, so `src/app.config.ts` is still checked. `tests/false-alarms.test.js` guards both directions.
- **`compat/compat` is off only for paths that cannot reach a browser** (`compatNodeCode`, `compatNodeScripts`: server, tests, configs, `scripts/` outside `src`/`public`/`static`/`assets`). A Node package laid out otherwise should set its own `browserslist` (for example `node >= 22`).
- **`scss/operator-no-newline-after` stays off** — Prettier wraps a long `calc()` right after the operator, which that rule forbids. `tests/stylelint-and-comment-rules.test.js` guards it.
- **TypeScript files outside the tsconfig `include` get their own program** (`typescriptParser.js`) — with `project: true` the parser alone reports a fatal error and nothing in the file is linted. Use `typescriptParser`, not `@typescript-eslint/parser`, in any override that sets `project`. Those programs share a per-tsconfig source cache and `oldProgram`; keep the linted text out of the cache.
- **A parser wrapper passes on every upstream export** — `typescriptParser` / `typescriptScriptParser` spread `@typescript-eslint/parser`; consumers call `parser.clearCaches()`, which also has to drop the wrapper's own caches. `tests/typescript-parser-exports.test.js` guards it.
- **`import-x/extensions` cannot accept both forms** — it is off (`tsExtensionImports`) where the file's tsconfig sets `allowImportingTsExtensions`, read with `extends` and references (`allowsTsExtensions`). `tests/ts-extension-imports.test.js` guards it.
- **Markdown is linted as `markdown/gfm`** (commonmark reads `- [x]` as a label reference) with `frontmatter: 'yaml'` and the GitHub alert labels (`[!NOTE]`) allowed, and **`no-undef` is off for TypeScript files only** (`NodeJS.Timeout`; `tsc` reports undefined names).
- **The jest `globalPackage` is detected per consumer project; never hardcode it** — `settings.jest.globalPackage` in `jestJs`/`jestTs` comes from `detectJestGlobalPackage()` (`configs/eslint-config/jest-global-package.js`, reads the nearest package.json). Jest repos import from `@jest/globals`, Vitest repos from `vitest`; a single hardcoded value gives false `jest/require-hook` errors on every top-level describe/hook in the other stack. `tests/jest-global-package.test.js` guards it.
- **`project: true` cannot lint a solution-style tsconfig root** — the root `tsconfig.json` of Vite and new Angular CLI projects (`files: []` plus `references`) includes nothing, so up to 10.3.22 TypeScript files there failed to parse or were linted without compiler options. `typescriptProject.js` lists the referenced configs instead (plus a glob for nested packages) and keeps `true` everywhere else; do not switch to `projectService`, which would override consumers' own `project`. The per-file fallback in `typescriptParser.js` (also reached by a solution-style config below a plain root) takes its compiler options from the referenced config, never from the solution file. `tests/typescriptProject.test.js` guards it.
- **CloudFront Functions get no rule that asks for syntax their runtime lacks** (`cloudfrontFunctions.js`, matched by content, last in `baseOverrides`). Off, not unfixed: a warning gets it written by hand. Judge each new rule or plugin upgrade against the AWS list; `tests/cloudfront-functions.test.js`.

## Testing

- **Framework:** Vitest v4 with `environment: 'node'`
- **Test location:** `tests/**/*.test.js`
- **Timeout:** 10s per test (ESLint config loading can be slow)
- **Run:** `npm test` (or `npx vitest run`)
- **Coverage:** `npm run test:coverage` — V8 provider, outputs text + JSON + HTML
- **Use `npx vitest run --no-file-parallelism` for a trustworthy full-suite signal.** Every test file builds its own ESLint instance (and the TS-aware ones a full TypeScript program), so running all 15 files in parallel starves the workers and produces a cascade of bogus 60-120s timeouts across unrelated files. Measured on an M1 Ultra: parallel ~1210s with 12 failing files; serial ~211s and clean. The parallel result is noise, not signal.
- `consumer-simulation.test.js` pins typescript to `~6.0` because typescript-eslint peers `<6.1.0` and refuses TS 7; lift the pin when typescript-eslint supports TS 7.
- **`npx eslint .` is clean on this repo, `tests/` included** — keep it that way; a new finding comes from your change.
