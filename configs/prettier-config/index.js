const config = {
  arrowParens: 'always',
  bracketSameLine: false,
  bracketSpacing: true,
  embeddedLanguageFormatting: 'auto',
  endOfLine: 'lf',
  htmlWhitespaceSensitivity: 'css',
  overrides: [
    {
      files: '*.md',
      options: {
        proseWrap: 'preserve',
      },
    },
    {
      files: '*.json',
      options: {
        parser: 'json',
      },
    },
    // npm writes these with `JSON.stringify(value, null, 2)`; the `json` parser
    // above joins their short arrays, which the next `npm install` undoes. Keep
    // last: a later override wins.
    {
      files: [
        'package.json',
        'package-lock.json',
        'npm-shrinkwrap.json',
        'composer.json',
      ],
      options: {
        parser: 'json-stringify',
      },
    },
  ],
  printWidth: 80,
  proseWrap: 'always',
  quoteProps: 'as-needed',
  semi: true,
  singleAttributePerLine: true,
  singleQuote: true,
  tabWidth: 2,
  trailingComma: 'all',
  useTabs: false,
  vueIndentScriptAndStyle: false,
};

export default config;
