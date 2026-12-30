import postcssStringify from 'postcss/lib/stringify';

const stringifyRoot = (root, builder) => {
  if (root.source.syntax) {
    root.source.syntax.stringify(root, builder);
  } else {
    postcssStringify(root, builder);
  }
};

const stringify = (node, builder) => {
  if (node.type !== 'document') {
    const syntax = node.source.syntax || node.root().source.syntax;
    if (syntax?.stringify) {
      syntax.stringify(node, builder);
    } else {
      postcssStringify(node, builder);
    }
    return;
  }

  // A page with no styles is written back as it was read
  if (node.nodes.length === 0) {
    builder(node.source.input.css);
    return;
  }

  for (const root of node.nodes) {
    builder(root.raws.codeBefore, root, 'codeBefore');
    stringifyRoot(root, builder);
    builder(root.raws.codeAfter || '', root, 'codeAfter');
  }
};

export default stringify;
