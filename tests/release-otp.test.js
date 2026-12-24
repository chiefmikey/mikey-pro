import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const helper = path.join(
  import.meta.dirname,
  '..',
  'scripts',
  'release-otp.zsh',
);

// Runs _mp_fresh_otp with a stub `secret`; returns its output and how many times the stub was called.
const run = (stubBody, preamble = '') => {
  const dir = mkdtempSync(path.join(tmpdir(), 'otp-'));
  const calls = path.join(dir, 'calls');
  writeFileSync(calls, '');
  const script = `
    secret() { echo x >> ${calls}; ${stubBody}; }
    _MP_OTP_SLEEP=0
    source ${helper}
    ${preamble}
    _mp_fresh_otp; echo "rc=$? reply=$REPLY"
  `;
  const out = execFileSync('zsh', ['-c', script], { encoding: 'utf8' });
  const count = readFileSync(calls, 'utf8').split('\n').filter(Boolean).length;
  return { count, out };
};

describe('release one-time code helper', () => {
  it('stops at once when 1Password is throttled (exit 3)', () => {
    const { count, out } = run('echo "STOP retry before 09:00" >&2; return 3');
    expect(count).toBe(1);
    expect(out).toContain('rc=3');
    expect(out).toContain('retry before 09:00');
  });

  it('returns a fresh code on the first read', () => {
    const { count, out } = run('echo 123456');
    expect(count).toBe(1);
    expect(out).toContain('rc=0 reply=123456');
  });

  it('retries at most 12 times when the code has not rolled', () => {
    const { count, out } = run('echo 111111', '_mp_last_otp=111111');
    expect(count).toBe(12);
    expect(out).toContain('rc=1');
  });
});
