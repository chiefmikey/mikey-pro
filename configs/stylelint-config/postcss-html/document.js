import { Document as PostcssDocument } from 'postcss';

import stringify from './stringify.js';

/** One root for each style block or style attribute of a page */
export default class Document extends PostcssDocument {
  append(...nodes) {
    this.last.append(...nodes);
    return this;
  }

  each(visitor) {
    const results = this.nodes.map((node) => node.each(visitor));
    return results.every((result) => result !== false) && results.pop();
  }

  insertAfter(exist, add) {
    exist.append(add);
    return this;
  }

  insertBefore(exist, add) {
    exist.prepend(add);
    return this;
  }

  prepend(...nodes) {
    this.first.prepend(...nodes);
    return this;
  }

  toString(stringifier) {
    return super.toString(stringifier || { stringify });
  }
}
