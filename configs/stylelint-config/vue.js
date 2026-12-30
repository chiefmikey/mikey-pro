/**
 * Vue components: what stylelint-config-recommended-vue and stylelint-config-html
 * gave up to 10.3.x. Extended rather than inlined, so that our own rules still
 * override these.
 */

import postcssHtml from './postcss-html/index.js';

const vueRules = {
  'declaration-property-value-no-unknown': [
    true,
    { ignoreProperties: { '/.*/': String.raw`/v-bind\(.+\)/` } },
  ],
  'function-no-unknown': [true, { ignoreFunctions: ['v-bind'] }],
  'selector-pseudo-class-no-unknown': [
    true,
    { ignorePseudoClasses: ['deep', 'global', 'slotted'] },
  ],
  'selector-pseudo-element-no-unknown': [
    true,
    { ignorePseudoElements: ['v-deep', 'v-global', 'v-slotted'] },
  ],
};

export default {
  overrides: [
    {
      customSyntax: postcssHtml,
      extends: ['stylelint-config-recommended'],
      files: ['*.vue', '**/*.vue'],
      rules: vueRules,
    },
  ],
};
