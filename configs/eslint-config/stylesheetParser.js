// Parser for the CSS, SCSS and Less overrides. ESLint's default parser reads a
// stylesheet as JavaScript and stops at the first `:` with a fatal error, so no
// rule ever ran. This one hands ESLint the text with an empty syntax tree:
// `prettier/prettier` works on the text alone, and Stylelint owns the content.
const positionAt = (lines) => ({
  column: lines.at(-1).length,
  line: lines.length,
});

export const stylesheetParser = {
  meta: { name: 'mikey-pro/stylesheet-parser', version: '1.0.0' },
  parseForESLint: (text) => ({
    ast: {
      body: [],
      comments: [],
      loc: {
        end: positionAt(text.split(/\r\n|[\n\r\u2028\u2029]/u)),
        start: { column: 0, line: 1 },
      },
      range: [0, text.length],
      sourceType: 'module',
      tokens: [],
      type: 'Program',
    },
  }),
};
