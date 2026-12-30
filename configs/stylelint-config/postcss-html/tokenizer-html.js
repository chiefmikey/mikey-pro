/**
 * htmlparser2 12 tokenizer that finds the same style blocks as htmlparser2 8 did
 * under postcss-html 1.8.1
 */

import { Tokenizer } from 'htmlparser2';

const GREATER_THAN = '>'.codePointAt(0);
const LETTER_I = 'i'.codePointAt(0);
const LETTER_S = 's'.codePointAt(0);
const LETTER_T = 't'.codePointAt(0);

const NOTHING = new Uint8Array(0);

export default class HtmlTokenizer extends Tokenizer {
  // htmlparser2 8 read <style> inside <svg> and <math> as raw text too. The
  // parser still has to know it is inside one, to honor <style /> there.
  stateBeforeTagName(code) {
    this.cbs.isInForeignContext = () => false;
    super.stateBeforeTagName(code);
    delete this.cbs.isInForeignContext;
  }

  /**
   * Only <script>, <style> and <title> hide their content. Treating <textarea>,
   * <iframe> or <xmp> as raw text would skip styles under a Vue or Svelte
   * component that happens to share the name.
   */
  enterTagBody() {
    const first = this.currentSequence.at(2);
    const second = this.currentSequence.at(3);
    const isRaw =
      first === LETTER_S || (first === LETTER_T && second === LETTER_I);
    if (!isRaw) {
      this.isSpecial = false;
      this.currentSequence = NOTHING;
    }
    super.enterTagBody();
  }

  // `<title />` must not swallow the rest of the file
  stateInSelfClosingTag(code) {
    if (code === GREATER_THAN) {
      this.isSpecial = false;
      this.currentSequence = NOTHING;
    }
    super.stateInSelfClosingTag(code);
  }
}
