/**
 * Picks the syntax for `<style lang="...">`. The preprocessor syntaxes are
 * loaded only when a page asks for one: the project's copy first, then ours.
 */

import { createRequire } from 'node:module';
import path from 'node:path';

import { cssSyntax } from './syntaxes.js';

const languages = [
  { lang: 'sass', module: 'postcss-sass', test: /^sass$/iu },
  { lang: 'scss', module: 'postcss-scss', test: /^scss$/iu },
  { lang: 'less', module: 'postcss-less', test: /^less$/iu },
  { lang: 'sugarss', module: 'sugarss', test: /^s(?:ugar)?ss$/iu },
  { lang: 'stylus', module: 'postcss-styl', test: /^styl(?:us)?$/iu },
];

const tryRequire = (from, moduleName) => {
  try {
    return createRequire(from)(moduleName);
  } catch (error) {
    if (error.code === 'MODULE_NOT_FOUND') {
      return null;
    }
    throw error;
  }
};

const loadSyntax = (moduleName) =>
  tryRequire(path.join(process.cwd(), '__placeholder__.js'), moduleName) ??
  tryRequire(import.meta.url, moduleName);

// Returns null for a language it does not know, or whose syntax is not
// installed, and that style block is not linted.
const resolveSyntax = (lang = 'css', defaultSyntax = false) => {
  if (/^(?:css|postcss)$/iu.test(lang)) {
    return defaultSyntax || cssSyntax;
  }
  const language = languages.find(({ test }) => test.test(lang));
  return language ? loadSyntax(language.module) : null;
};

export default resolveSyntax;
