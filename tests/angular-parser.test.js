import angularConfig from '../configs/eslint-config-angular/index.js';

// A later entry wins, so the raw @typescript-eslint/parser set here was masked
// by the shared `ts` override. Any reorder would have dropped the per-file
// fallback for TypeScript files outside the tsconfig `include`.
describe('Angular config TypeScript parser', () => {
  it('sets no TypeScript parser but the shared one', () => {
    const names = angularConfig
      .filter((entry) => entry.files?.some((glob) => /ts/u.test(String(glob))))
      .map((entry) => entry.languageOptions?.parser)
      .filter(Boolean)
      .map((parser) => parser.meta?.name);

    expect(new Set(names)).toStrictEqual(
      new Set(['mikey-pro/typescript-parser']),
    );
  });
});
