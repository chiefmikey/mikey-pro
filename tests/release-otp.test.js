import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseSeed, totp } from '../scripts/totp.mjs';

const scripts = path.join(import.meta.dirname, '..', 'scripts');
const helper = path.join(scripts, 'release-otp.zsh');
// The RFC 6238 test key "12345678901234567890" in base32: a public fixture.
const SEED = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

// Sources the helper with a stub `secret`; returns the output and what the stub was asked for.
const run = (body) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'otp-'));
  const calls = path.join(dir, 'calls');
  writeFileSync(calls, '');
  const script = `
    secret() { echo "$2 $OP_CACHE_DISABLE $HEY_OP_CACHE_DISABLED" >> ${calls}; echo ${SEED}; }
    sleep() { echo "slept $1"; }
    source ${helper}
    () { local _mp_seed; ${body} }
    echo "seed-after=[$_mp_seed]"
  `;
  const out = execFileSync('zsh', ['-c', script], { encoding: 'utf8' });
  return {
    calls: readFileSync(calls, 'utf8').split('\n').filter(Boolean),
    out,
  };
};

// Replaces the code generator with a fixed sequence of "<code> <seconds left>" answers.
const sequence = (...answers) => `
  answers=(${answers.map((answer) => `'${answer}'`).join(' ')})
  count=$(mktemp); print 0 > $count
  _mp_totp() { local n=$(( $(<$count) + 1 )); print $n > $count; print -r -- $answers[$n] }
  _mp_fresh() { _mp_fresh_otp; echo "rc=$? reply=$REPLY" }
`;

// Appendix B uses the same digits, cut to each hash's key length.
const key = (length) =>
  Buffer.from('1234567890'.repeat(7).slice(0, length), 'ascii');

describe('RFC 6238 codes', () => {
  it.each([
    [59, '94287082', '46119246', '90693936'],
    [1_111_111_109, '07081804', '68084774', '25091201'],
    [1_111_111_111, '14050471', '67062674', '99943326'],
    [1_234_567_890, '89005924', '91819424', '93441116'],
    [2_000_000_000, '69279037', '90698825', '38618901'],
    [20_000_000_000, '65353130', '77737706', '47863826'],
  ])('matches the appendix B vectors at %i', (time, ...expected) => {
    const [sha1, sha256, sha512] = expected;
    const code = (algorithm, length) =>
      totp({ algorithm, digits: 8, key: key(length), period: 30 }, time);

    expect(code('sha1', 20)).toBe(sha1);
    expect(code('sha256', 32)).toBe(sha256);
    expect(code('sha512', 64)).toBe(sha512);
  });

  it('reads a bare base32 seed and an otpauth URI alike', () => {
    const uri = `otpauth://totp/npm:someone?secret=${SEED}&issuer=npm`;

    expect(totp(parseSeed(uri), 59)).toBe('287082');
    expect(totp(parseSeed(SEED.toLowerCase()), 59)).toBe('287082');
    expect(
      parseSeed(`${uri}&digits=8&period=60&algorithm=SHA256`),
    ).toMatchObject({ algorithm: 'sha256', digits: 8, period: 60 });
  });

  it('refuses what is not a seed without echoing it', () => {
    expect(() => parseSeed('123456')).toThrow(/^seed is not base32$/u);
    expect(() => parseSeed('')).toThrow(/^seed is empty$/u);
    expect(() => parseSeed('otpauth://hotp/x?secret=AAAA')).toThrow(/totp/u);
  });
});

describe('release one-time code helper', () => {
  it('asks 1Password once for any number of codes, with both caches off', () => {
    const { calls, out } = run(`
      _mp_load_seed
      ${sequence('111111 30', '222222 20', '333333 10')}
      _mp_fresh; _mp_fresh; _mp_fresh
    `);

    expect(calls).toStrictEqual([expect.stringMatching(/^TOTP_\w+ 1 1$/u)]);
    expect(out).toContain('rc=0 reply=333333');
    expect(out).toContain('seed-after=[]');
  });

  it('computes a real code from the seed it read', () => {
    const { out } = run('_mp_load_seed; _mp_totp');

    expect(out).toMatch(/^\d{6} \d{1,2}$/mu);
    expect(out).not.toContain(SEED);
  });

  it.each([
    ['the code was already used', '111111 17', '111111'],
    ['the code is about to expire', '999999 4', ''],
  ])('waits for the next window when %s', (_why, first, used) => {
    const { out } = run(`
      ${sequence(first, '222222 30')}
      _mp_last_otp=${used}; _mp_fresh
    `);

    expect(out).toContain(`slept ${first.split(' ')[1]}`);
    expect(out).toContain('rc=0 reply=222222');
  });

  it('gives up when no new code ever arrives', () => {
    const { out } = run(`
      ${sequence('111111 30', '111111 30', '111111 30')}
      _mp_last_otp=111111; _mp_fresh
    `);

    expect(out).toContain('rc=1');
  });

  it('stops at once when 1Password is throttled (exit 3)', () => {
    const { out } = run(`
      tries=$(mktemp)
      secret() { echo x >> $tries; echo "STOP retry before 09:00" >&2; return 3 }
      _mp_load_seed; echo "rc=$? reads=$(grep -c x $tries)"
    `);

    expect(out).toContain('rc=3 reads=1');
    expect(out).toContain('retry before 09:00');
  });

  it('counts only npm refusing the code as worth another try', () => {
    const { out } = run(`
      _mp_otp_refused 'npm error code EOTP'; echo "eotp=$?"
      _mp_otp_refused 'npm error code E403'; echo "forbidden=$?"
      _mp_otp_refused 'Enter one-time password:'; echo "prompt=$?"
    `);

    expect(out).toContain('eotp=0');
    expect(out).toContain('forbidden=1');
    expect(out).toContain('prompt=1');
  });

  it('never passes a code to npm as an argument', () => {
    const publish = readFileSync(
      path.join(scripts, 'release-publish.zsh'),
      'utf8',
    );

    expect(publish).not.toContain('--otp');
  });
});
