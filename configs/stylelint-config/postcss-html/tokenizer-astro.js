/** postcss-html's Astro tokenizer: skips the frontmatter */

import JsxLikeTokenizer from './tokenizer-jsx.js';

const MINUS = '-'.codePointAt(0);
const LINE_FEED = '\n'.codePointAt(0);

export default class AstroTokenizer extends JsxLikeTokenizer {
  hasFrontmatter = false;

  stateText(code) {
    if (!this.hasFrontmatter && this.skipFrontmatter(code)) {
      return;
    }
    super.stateText(code);
  }

  skipFrontmatter(code) {
    const start = this.index - this.offset;
    let fence;
    if (code === MINUS && start === 0 && this.buffer.startsWith('---')) {
      fence = 3;
    } else if (
      code === LINE_FEED &&
      this.buffer.slice(start, start + 4) === '\n---'
    ) {
      fence = 4;
    } else {
      return false;
    }
    const closeIndex = this.buffer.indexOf('\n---', start + fence);
    if (closeIndex === -1) {
      return false;
    }
    this.index = closeIndex + 3;
    this.hasFrontmatter = true;
    return true;
  }
}
