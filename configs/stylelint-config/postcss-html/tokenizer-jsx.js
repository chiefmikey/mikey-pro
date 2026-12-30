/** postcss-html's Svelte tokenizer: reads `{...}` as one attribute value */

import jsTokens from 'js-tokens';

import HtmlTokenizer from './tokenizer-html.js';

const OPEN_BRACE = '{'.codePointAt(0);

// Tokenizer state and quote type, by value: htmlparser2 does not export states
const BEFORE_ATTRIBUTE_NAME = 8;
const UNQUOTED = 1;

const getIndexOfExpressionEnd = (source, startIndex) => {
  let index = startIndex;
  let depth = 0;
  for (const { value } of jsTokens(source.slice(startIndex))) {
    if (value === '}') {
      if (depth === 0) {
        return index;
      }
      depth -= 1;
    } else if (value === '{') {
      depth += 1;
    }
    index += value.length;
  }
  return null;
};

export default class JsxLikeTokenizer extends HtmlTokenizer {
  stateBeforeAttributeValue(code) {
    if (code === OPEN_BRACE) {
      const startIndex = this.index;
      const endIndex = getIndexOfExpressionEnd(this.buffer, startIndex + 1);
      if (endIndex !== null) {
        this.sectionStart = startIndex;
        this.index = endIndex + 1;

        this.cbs.onattribdata(this.sectionStart, this.index);
        this.sectionStart = -1;
        this.cbs.onattribend(UNQUOTED, this.index);
        this.state = BEFORE_ATTRIBUTE_NAME;
        this.stateBeforeAttributeName(this.buffer.codePointAt(this.index));
        return;
      }
    }
    super.stateBeforeAttributeValue(code);
  }
}
