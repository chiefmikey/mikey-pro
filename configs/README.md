# mikey-pro

AI agent code quality guardrails — ESLint 10, Prettier, and Stylelint in one install.

[![npm version](https://img.shields.io/npm/v/mikey-pro.svg)](https://www.npmjs.com/package/mikey-pro)

## Install

```bash
npm install --save-dev mikey-pro eslint@^10 prettier stylelint@^17
```

For framework projects, install the framework variant instead (mikey-pro comes transitively):

```bash
npm install --save-dev @mikey-pro/eslint-config-react eslint@^10 prettier    # React / Next.js
npm install --save-dev @mikey-pro/eslint-config-vue eslint@^10 prettier      # Vue / Nuxt
npm install --save-dev @mikey-pro/eslint-config-svelte eslint@^10 prettier   # Svelte / SvelteKit
npm install --save-dev @mikey-pro/eslint-config-angular eslint@^10 prettier  # Angular
```

Already on ESLint 9? npm refuses to move the preset in place. Remove both, then install them together:

```bash
npm uninstall @mikey-pro/eslint-config-react eslint
npm install --save-dev @mikey-pro/eslint-config-react@latest eslint@^10
```

> **TypeScript 7 is not yet supported by typescript-eslint.** Keep `typescript` below 6.1 (for example `typescript@~6.0`) for linting until typescript-eslint adds TS 7 support.

## Setup

**eslint.config.js**

```js
export { default } from 'mikey-pro';
```

**package.json**

```json
{
  "prettier": "mikey-pro/prettier",
  "stylelint": { "extends": "mikey-pro/stylelint" }
}
```

Or as standalone config files, using the same subpaths:

**prettier.config.js**

```js
export { default } from 'mikey-pro/prettier';
```

**stylelint.config.js**

```js
export { default } from 'mikey-pro/stylelint';
```

> Import the `mikey-pro/prettier` and `mikey-pro/stylelint` subpaths, not
> `@mikey-pro/prettier-config` / `@mikey-pro/stylelint-config`. Those standalone
> packages are for projects that want only that one config and are not installed
> by the command above, so importing them from a shim fails with
> `ERR_MODULE_NOT_FOUND`.

## What's Included

- **ESLint 10** flat config with 25+ plugins — code quality, security, imports, TypeScript, formatting
- **Prettier** config — consistent formatting across JS, TS, JSON, CSS, HTML, Markdown, YAML
- **Stylelint** config — CSS/SCSS best practices, property ordering, selector limits
- **Targeted escapes** — `// eslint-disable` comments are allowed
  (`noInlineConfig: false`) for genuine edge cases, and unused ones are reported

## Subpath Exports

```js
import config from 'mikey-pro'; // ESLint flat config array
import { baseConfig } from 'mikey-pro/eslint/base-config.js'; // Base config object
import { baseOverrides } from 'mikey-pro/eslint/overrides.js'; // File-specific overrides
```

## Packages

| Package                            | Description                                  |
| ---------------------------------- | -------------------------------------------- |
| `mikey-pro`                        | Unified base — ESLint + Prettier + Stylelint |
| `@mikey-pro/eslint-config-react`   | React/Next.js rules                          |
| `@mikey-pro/eslint-config-vue`     | Vue/Nuxt rules                               |
| `@mikey-pro/eslint-config-svelte`  | Svelte/SvelteKit rules                       |
| `@mikey-pro/eslint-config-angular` | Angular rules                                |
| `@mikey-pro/ruff-config`           | Python guardrails (Ruff)                     |

## License

MIT
