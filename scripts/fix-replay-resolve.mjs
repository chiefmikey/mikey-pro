// Preloaded by fix-replay.mjs, also into the thread Prettier runs in.
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// A repo with nothing installed still names our package in its Prettier config;
// it gets the one from this checkout.
const OURS = {
  '@mikey-pro/prettier-config': '../configs/prettier-config/index.js',
  '@mikey-pro/stylelint-config': '../configs/stylelint-config/index.js',
  'mikey-pro/prettier': '../configs/prettier-config/index.js',
  'mikey-pro/stylelint': '../configs/stylelint-config/index.js',
};
registerHooks({
  resolve: (specifier, context, next) => {
    try {
      return next(specifier, context);
    } catch (error) {
      if (!Object.hasOwn(OURS, specifier)) {
        throw error;
      }
      const file = path.join(import.meta.dirname, OURS[specifier]);
      return { shortCircuit: true, url: pathToFileURL(file).href };
    }
  },
});
