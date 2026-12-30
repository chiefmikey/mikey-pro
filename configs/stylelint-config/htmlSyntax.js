/**
 * postcss-html that copes with server templates. A value a template fills in is
 * not hard-coded, so rules see `inherit` in its place. Jinja, ERB and PHP tags
 * inside a <style> block are not CSS, so a file that will not parse is read again
 * with its tags blanked out.
 */

import postcssHtml from './postcss-html/index.js';

const templateTag = /\{\{|\{%|<%|<\?/u;
const wholeTags =
  /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{#[\s\S]*?#\}|<%[\s\S]*?%>|<\?[\s\S]*?\?>/gu;

// postcss writes raws.value.raw back while the value is unchanged, so the file
// keeps its own text.
const hideTemplatedValues = (tree) => {
  tree.walkDecls((decl) => {
    if (templateTag.test(decl.value)) {
      decl.raws.value = {
        raw: decl.raws.value?.raw ?? decl.value,
        value: 'inherit',
      };
      decl.value = 'inherit';
    }
  });
  return tree;
};

// Same length and line breaks, so findings keep their positions
const blankTags = (text) =>
  text.replaceAll(wholeTags, (tag) => tag.replaceAll(/[^\n\r]/gu, ' '));

// `--fix` writes such a file back as it was: the tree no longer holds its tags
const parseWithoutTags = (text, options) => {
  const tree = postcssHtml.parse(blankTags(text), options);
  tree.walkDecls((decl) => {
    if (decl.value.trim() === '') {
      decl.remove();
    }
  });
  tree.raws.template = text;
  return tree;
};

const parse = (source, options) => {
  try {
    return hideTemplatedValues(postcssHtml.parse(source, options));
  } catch (error) {
    const text = String(source);
    if (error.name !== 'CssSyntaxError' || !templateTag.test(text)) {
      throw error;
    }
    return parseWithoutTags(text, options);
  }
};

const stringify = (node, builder) => {
  if (node.raws.template === undefined) {
    postcssHtml.stringify(node, builder);
  } else {
    builder(node.raws.template);
  }
};

export default { parse, stringify };
