// `prettier/prettier` reports each edit of one reformat as its own fix. ESLint
// skips any fix that overlaps another rule's and applies all that do not, so
// `--fix` wrote files that did not parse, two ways: half a reformat (a `}`
// without its `{`), and a whole edit beside another rule's that never touched it
// (a comma added twice). So the reformat is one fix that claims the whole file:
// ESLint applies all of it and nothing else in that pass, or leaves it for the
// next. Nothing smaller is safe.

const isSilenced = (sourceCode, ruleId) => {
  const directives = (
    sourceCode.getDisableDirectives?.().directives ?? []
  ).filter(({ value }) => {
    const names = value.replaceAll(/["']/gu, '').split(',');
    return !value.trim() || names.some((name) => name.trim() === ruleId);
  });

  return ({ column, line }) => {
    let off = false;
    for (const { node, type } of directives) {
      const { end, start } = node.loc;
      if (
        (type === 'disable-line' && line === start.line) ||
        (type === 'disable-next-line' && line === end.line + 1)
      ) {
        return true;
      }
      const isBefore =
        start.line < line || (start.line === line && start.column <= column);
      if (isBefore && (type === 'disable' || type === 'enable')) {
        off = type === 'disable';
      }
    }
    return off;
  };
};

const asEdit = { replaceTextRange: (range, text) => ({ range, text }) };

// The edits applied to the text, as one edit of all of it.
const joinEdits = (source, edits) => {
  let text = '';
  let end = 0;
  for (const edit of edits) {
    text += source.slice(end, edit.range[0]) + edit.text;
    end = edit.range[1];
  }
  return { range: [0, source.length], text: text + source.slice(end) };
};

const reportWhole = (context, reports) => {
  const { id, sourceCode } = context;
  const edits = reports.map(({ fix }) => fix?.(asEdit)).filter(Boolean);
  const isDisabled = isSilenced(sourceCode, id);
  // An edit a comment switches off cannot be left out of the reformat it belongs
  // to, so then nothing is fixed.
  const isHeld = reports.some(({ fix, loc }) => fix && isDisabled(loc.start));
  const whole =
    !isHeld && edits.length > 0 && joinEdits(sourceCode.text, edits);
  // The first report with an edit carries the fix; a copy on each would make the
  // results (and ESLint's cache) grow with the square of the file.
  const carrier = reports.find(({ fix }) => fix);

  for (const descriptor of reports) {
    const fix = whole && descriptor === carrier ? () => whole : undefined;
    context.report({ ...descriptor, fix });
  }
};

const wholeRule = (rule) => ({
  ...rule,
  create: (context) => {
    const reports = [];
    const listeners = rule.create(
      Object.create(context, {
        report: { value: (descriptor) => reports.push(descriptor) },
      }),
    );

    return Object.fromEntries(
      Object.entries(listeners).map(([selector, listener]) => [
        selector,
        (node) => {
          listener(node);
          reportWhole(context, reports.splice(0));
        },
      ]),
    );
  },
});

// Changed in place, so the plugin stays the object a consumer's config registers.
export const keepFormattingWhole = (prettier) => {
  prettier.rules.prettier = wholeRule(prettier.rules.prettier);
};
