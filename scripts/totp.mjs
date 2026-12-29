// RFC 6238 one-time codes computed locally, so a release reads the npm seed once
// instead of asking 1Password for a code per package.
// CLI: seed or otpauth:// URI on stdin (never argv) -> "<code> <seconds left>".
/* eslint-disable no-bitwise -- base32 decoding and RFC 4226 truncation are bit operations */
import { createHmac } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// eslint-disable-next-line no-secrets/no-secrets -- the public RFC 4648 alphabet
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

const decodeBase32 = (text) => {
  const clean = text.replaceAll(/[\s=-]/gu, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes = [];

  for (const char of clean) {
    const index = BASE32.indexOf(char);

    // Never echo the input: it is the secret.
    if (index === -1) {
      throw new Error('seed is not base32');
    }
    value = ((value << 5) | index) & 0x0f_ff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  if (bytes.length === 0) {
    throw new Error('seed is empty');
  }

  return Buffer.from(bytes);
};

export const parseSeed = (input) => {
  const text = input.trim();

  if (!text.startsWith('otpauth://')) {
    return {
      algorithm: 'sha1',
      digits: 6,
      key: decodeBase32(text),
      period: 30,
    };
  }
  if (!text.startsWith('otpauth://totp/')) {
    throw new Error('only time-based (totp) seeds are supported');
  }

  const query = new URLSearchParams(text.slice(text.indexOf('?') + 1));

  return {
    algorithm: (query.get('algorithm') ?? 'SHA1').toLowerCase(),
    digits: Number(query.get('digits') ?? 6),
    key: decodeBase32(query.get('secret') ?? ''),
    period: Number(query.get('period') ?? 30),
  };
};

export const totp = ({ algorithm, digits, key, period }, unixSeconds) => {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(unixSeconds / period)));

  const hmac = createHmac(algorithm, key).update(counter).digest();
  const offset = hmac.at(-1) & 0xf;
  const number = hmac.readUInt32BE(offset) & 0x7f_ff_ff_ff;

  return String(number % 10 ** digits).padStart(digits, '0');
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href
) {
  try {
    const seed = parseSeed(readFileSync(0, 'utf8'));
    const now = Math.floor(Date.now() / 1000);

    process.stdout.write(
      `${totp(seed, now)} ${seed.period - (now % seed.period)}\n`,
    );
  } catch (error) {
    process.stderr.write(`totp: ${error.message}\n`);
    process.exitCode = 1;
  }
}
