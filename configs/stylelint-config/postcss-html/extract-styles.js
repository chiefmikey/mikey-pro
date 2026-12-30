import { Parser } from 'htmlparser2';

import resolveSyntax from './syntax-resolver.js';
import { cssSafeSyntax } from './syntaxes.js';
import buildTemplateSyntax from './template-syntax.js';
import AstroTokenizer from './tokenizer-astro.js';
import HtmlTokenizer from './tokenizer-html.js';
import JsxLikeTokenizer from './tokenizer-jsx.js';

const directivePattern = /(?:^|\s+)postcss-(\w+)(?:\s+|$)/iu;
// Files whose every <style> is read, even an empty one that names a src
const standardFilePatterns = [
  /\.(?:\w*html?|php\d*)$/iu,
  /\.(?:xht|xslt?|jsp|aspx?|ejs|twig|liquid|m(?:ark)?d(?:ow)?n|mk?d)$/iu,
];

const iterateCode = (source, handlers) => {
  const { onStyleAttribute, onStyleTag, tokenizer } = handlers;
  const openTags = new Set();
  let isDisabled = false;
  let isIgnored = false;
  let style = null;

  const parser = new Parser(
    {
      onattribute(name, content, quote) {
        if (isDisabled || isIgnored || name !== 'style') {
          return;
        }
        // htmlparser2 12 points past a closing quote, not at it
        const endIndex =
          quote === '"' || quote === "'"
            ? parser.endIndex - 1
            : parser.endIndex;
        const startIndex = endIndex - content.length;
        if (
          source.charAt(startIndex - 1) !== source.charAt(endIndex) ||
          !/\S/u.test(source.charAt(endIndex))
        ) {
          return;
        }
        onStyleAttribute({
          content,
          inline: true,
          startIndex,
        });
      },

      onclosetag(name) {
        openTags.delete(name);
        isIgnored = false;
        if (isDisabled || !style || name !== style.tagName) {
          return;
        }

        let content = source.slice(style.startIndex, parser.startIndex);

        const firstNewLine = /^[\t ]*\r?\n/u.exec(content);
        if (firstNewLine) {
          const offset = firstNewLine[0].length;
          style.startIndex += offset;
          content = content.slice(offset);
        }
        style.content = content.replace(/[\t ]*$/u, '');

        onStyleTag(style);
        style = null;
      },

      oncomment(data) {
        isIgnored = false;
        switch (directivePattern.exec(data)?.[1].toLowerCase()) {
          case 'enable': {
            isDisabled = false;
            break;
          }
          case 'disable': {
            isDisabled = true;
            break;
          }
          case 'ignore': {
            isIgnored = true;
            break;
          }
          // No default
        }
      },

      onopentag(name, attribute) {
        openTags.add(name);

        const wasIgnored = isIgnored;
        isIgnored = false;
        if (wasIgnored || name.toLowerCase() !== 'style') {
          return;
        }

        style = {
          attribute,
          inDocument:
            openTags.has('html') ||
            openTags.has('xsl:stylesheet') ||
            openTags.has('xsl:template'),
          startIndex: parser.endIndex + 1,
          tagName: name,
        };
      },
    },
    { Tokenizer: tokenizer },
  );

  parser.parseComplete(source);
};

const getSubString = (text, pattern) =>
  text ? pattern.exec(text)?.[1].toLowerCase() : undefined;

const getLang = (attribute) =>
  getSubString(attribute.type, /^\w+\/(?:x-)?(\w+)$/iu) ||
  getSubString(attribute.lang, /^(\w+)(?:\?.|$)/u) ||
  'css';

const tokenizerFor = (from) => {
  if (/\.svelte$/iu.test(from)) {
    return JsxLikeTokenizer;
  }
  return /\.astro$/iu.test(from) ? AstroTokenizer : HtmlTokenizer;
};

const extractStyles = (source, options) => {
  const styles = [];
  const from = options.from ?? '';
  const isStandard = standardFilePatterns.some((pattern) => pattern.test(from));
  const Tokenizer = tokenizerFor(from);

  const onStyleTag = (style) => {
    if (
      !(style.inDocument || isStandard) &&
      (style.attribute.src || style.attribute.href) &&
      !style.content.trim()
    ) {
      return;
    }
    style.lang = getLang(style.attribute);
    style.syntax = resolveSyntax(style.lang);

    if (style.syntax) {
      styles.push(style);
    }
  };

  const onStyleAttribute = (style) => {
    if (/\{[\s\S]*?\}/u.test(style.content)) {
      style.syntax = buildTemplateSyntax(
        resolveSyntax('css', Tokenizer === JsxLikeTokenizer && cssSafeSyntax),
      );
      style.lang = 'custom-template';
    } else {
      style.syntax = resolveSyntax('css');
      style.lang = 'css';
    }
    styles.push(style);
  };

  iterateCode(source, { onStyleAttribute, onStyleTag, tokenizer: Tokenizer });

  return styles;
};

export default extractStyles;
