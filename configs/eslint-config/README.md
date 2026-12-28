# @mikey-pro/eslint-config

Core ESLint 10 flat config — 25+ plugins for code quality, security, and formatting.

**Recommended:** Install `mikey-pro` instead for the full suite (ESLint + Prettier + Stylelint):

```bash
npm install --save-dev mikey-pro
```

## Standalone Install

```bash
npm install --save-dev @mikey-pro/eslint-config
```

```js
// eslint.config.js
export { default } from '@mikey-pro/eslint-config';
```

## Features

- 25+ ESLint plugins for comprehensive code quality
- TypeScript strict mode with project-aware rules
- Security, performance, and import organization rules
- Prettier integration for formatting
- Imports naming a `.ts` file pass where the file's tsconfig sets
  `allowImportingTsExtensions`
- CloudFront Functions are recognised by content, and no rule asks for syntax
  their runtime does not have
- noInlineConfig enabled — disable comments are blocked

## Supported File Types

JavaScript, TypeScript, JSON, YAML, TOML, HTML, CSS, SCSS, Markdown

See [Mikey Pro](https://github.com/chiefmikey/mikey-pro) for full documentation.
