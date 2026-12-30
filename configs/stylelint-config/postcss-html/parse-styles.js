import Input from 'postcss/lib/input';

import Document from './document.js';

const newLinePattern = /\r?\n|\r/gu;

// Turns offsets in the page into lines and columns, and back
const getLineEnds = (source) => [
  ...Array.from(source.matchAll(newLinePattern), (match) => match.index),
  source.length,
];

// Where a style starts in the page: lines and columns before it, and offset
const getOrigin = (lineEnds, offset) => {
  const found = lineEnds.findIndex((lineEnd) => lineEnd >= offset);
  const index = found === -1 ? lineEnds.length - 1 : found;
  const before = lineEnds[index - 1] ?? -1;
  return { column: offset - before - 1, line: index, offset };
};

// Moves a position inside one style to its position in the whole page
const moveLocation = (location, origin) => {
  if (!location) {
    return;
  }
  if (location.line === 1) {
    location.column += origin.column;
  }
  location.line += origin.line;
  if (typeof location.offset === 'number') {
    location.offset += origin.offset;
  }
  if (typeof location.endLine === 'number') {
    if (location.endLine === 1) {
      location.endColumn += origin.column;
    }
    location.endLine += origin.line;
  }
};

const moveNode = (node, origin) => {
  moveLocation(node.source.start, origin);
  moveLocation(node.source.end, origin);
};

const moveError = (error, origin) => {
  if (error?.name !== 'CssSyntaxError') {
    return;
  }
  moveLocation(error, origin);
  moveLocation(error.input, origin);
  error.message = error.message.replace(
    /:\d+:\d+:/u,
    `:${error.line}:${error.column}:`,
  );
};

const patchRoot = (root, syntax) => {
  const originalToString = root.toString;
  Object.defineProperty(root, 'toString', {
    configurable: true,
    enumerable: false,
    value(stringifier) {
      return originalToString.call(this, stringifier || syntax);
    },
  });
};

const parseStyle = (style, origin, options) => {
  const { content, inline, lang, syntax } = style;
  let root;
  try {
    root = syntax.parse(content, { ...options, map: false });
  } catch (error) {
    moveError(error, origin);
    throw error;
  }

  moveNode(root, origin);
  root.walk((node) => {
    moveNode(node, origin);
  });

  root.source.inline = Boolean(inline);
  root.source.lang = lang;
  root.source.syntax = syntax;
  patchRoot(root, syntax);
  return root;
};

const parseStyles = (source, options, styles) => {
  const document = new Document();
  const lineEnds = getLineEnds(source);
  let index = 0;

  for (const style of styles.toSorted((a, b) => a.startIndex - b.startIndex)) {
    const root = parseStyle(style, getOrigin(lineEnds, style.startIndex), {
      ...options,
      document: source,
    });
    root.raws.codeBefore = source.slice(index, style.startIndex);

    // Stylelint still reads this older name
    Object.defineProperty(root.raws, 'beforeStart', {
      configurable: true,
      get: () => root.raws.codeBefore,
      set: (value) => {
        root.raws.codeBefore = value;
      },
    });

    index = style.startIndex + (style.content || root.source.input.css).length;

    // Not enumerable, or toJSON() fails on the cycle
    Object.defineProperty(root, 'document', {
      configurable: true,
      enumerable: false,
      value: document,
      writable: true,
    });
    document.nodes.push(root);
  }

  const last = document.nodes.at(-1);
  if (last) {
    last.raws.codeAfter = index ? source.slice(index) : source;
  }
  document.source = {
    input: new Input(source, options),
    opts: options,
    start: { column: 1, line: 1 },
  };
  return document;
};

export default parseStyles;
