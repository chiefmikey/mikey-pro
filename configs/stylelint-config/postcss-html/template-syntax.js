/** CSS with `{ ... }` expressions in a style attribute, read as single words */

import Input from 'postcss/lib/input';
import postcssParse from 'postcss/lib/parse';
import Parser from 'postcss/lib/parser';
import tokenize from 'postcss/lib/tokenize';
import SafeParser from 'postcss-safe-parser/lib/safe-parser.js';

// Joins everything between a `{` and its `}` into one word token
const templateTokenize = (...options) => {
  const tokenizer = tokenize(...options);

  const nextToken = (...tokenOptions) => {
    const returned = [];
    let depth = 0;
    let lastPosition;
    let token = tokenizer.nextToken(...tokenOptions);

    while (token) {
      if (token[0] !== 'word') {
        if (token[0] === '{') {
          depth += 1;
        } else if (token[0] === '}') {
          depth -= 1;
        }
      }
      if (depth || returned.length > 0) {
        lastPosition = token[3] || token[2] || lastPosition;
        returned.push(token);
      }
      if (!depth) {
        break;
      }
      token = tokenizer.nextToken(...tokenOptions);
    }

    return returned.length > 0
      ? [
          'word',
          returned.map((part) => part[1]).join(''),
          returned[0][2],
          lastPosition,
        ]
      : token;
  };

  return { ...tokenizer, nextToken };
};

const withTemplates = (BaseParser, tokenizerOptions) =>
  class extends BaseParser {
    createTokenizer() {
      this.tokenizer = templateTokenize(this.input, tokenizerOptions);
    }
  };

const TemplateParser = withTemplates(Parser);
const TemplateSafeParser = withTemplates(SafeParser, { ignoreErrors: true });

const buildTemplateSyntax = (baseSyntax) => {
  const TemplatingParser =
    baseSyntax.parse === postcssParse ? TemplateParser : TemplateSafeParser;
  return {
    parse(css, options) {
      const parser = new TemplatingParser(new Input(css, options));
      parser.parse();
      return parser.root;
    },
    stringify(...options) {
      return baseSyntax.stringify(...options);
    },
  };
};

export default buildTemplateSyntax;
