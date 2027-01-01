# @mikey-pro/eslint-config-react

React-specific ESLint configuration extending the core Mikey Pro style guide.

## Installation

```bash
npm install --save-dev @mikey-pro/eslint-config-react eslint@^10 prettier
```

Already on ESLint 9? npm refuses to move the preset in place. Remove both, then install them together:

```bash
npm uninstall @mikey-pro/eslint-config-react eslint
npm install --save-dev @mikey-pro/eslint-config-react@latest eslint@^10
```

## Usage

```javascript
// eslint.config.js
export { default } from '@mikey-pro/eslint-config-react';
```

## Features

- React-specific rules and best practices
- JSX accessibility (a11y) rules
- React hooks validation
- Performance optimizations
- Extends core Mikey Pro configuration

See [Mikey Pro](https://github.com/chiefmikey/mikey-pro) for full documentation.
