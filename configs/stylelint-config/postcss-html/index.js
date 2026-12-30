/** postcss-html 1.8.1 as an ESM syntax object. See LICENSE in this folder. */

import extractStyles from './extract-styles.js';
import parseStyles from './parse-styles.js';
import stringify from './stringify.js';

const syntax = {
  parse: (source, options) => {
    const text = String(source);
    const parseOptions = { syntax, ...options };
    const document = parseStyles(
      text,
      parseOptions,
      extractStyles(text, parseOptions),
    );
    document.source.lang = 'html';
    document.source.syntax = parseOptions.syntax;
    return document;
  },
  stringify,
};

export default syntax;
