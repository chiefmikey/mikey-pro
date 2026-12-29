import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const publisher = path.join(
  import.meta.dirname,
  '..',
  'scripts',
  'release-publish.zsh',
);

// Every outside command is a stub: `npm` keeps its registry and its session in files, `expect` is the
// login, `secret` holds the seed, and the code generator hands out `codes` one-time codes and then fails.
const stubs = (dir) => `
  unset npm_config_userconfig # npx sets one
  export MP_NPM_SESSION=${dir}/npmrc
  sleep() { :; }
  secret() {
    echo "$2" >> ${dir}/reads
    [[ -e ${dir}/throttled ]] && { echo "STOP retry before 09:00" >&2; return 3; }
    echo stub
  }
  node() {
    [[ $1 == *totp.mjs ]] || { command node "$@"; return; }
    cat >/dev/null
    local left=$(<${dir}/codes)
    (( left > 0 )) || return 1
    echo $(( left - 1 )) > ${dir}/codes
    echo "$(( 100000 + left )) 30"
  }
  expect() { echo login >> ${dir}/log; echo session > $npm_config_userconfig; }
  npm() {
    case $1 in
      view)
        local live=(\${(f)"$(<${dir}/registry)"})
        (( \${live[(Ie)$2]} )) && echo \${2##*@} ;;
      whoami) [[ -s $npm_config_userconfig ]] ;;
      logout) echo logout >> ${dir}/log ;;
      publish)
        [[ -n $npm_config_otp ]] || return 1
        [[ -e ${dir}/refuse ]] && { echo "npm error code E403"; return 1; }
        [[ -e ${dir}/reused ]] && { rm ${dir}/reused; echo "npm error code EOTP"; return 1; }
        local line=\${(M)\${(f)"$(<package.json)"}:#  \\"name\\":*}
        echo "\${\${line#*: \\"}%\\",}@$_mp_ver" >> ${dir}/registry ;;
    esac
  }
`;

const sandboxes = [];

const sandbox = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'publish-'));
  sandboxes.push(dir);
  for (const name of ['log', 'reads', 'registry']) {
    writeFileSync(path.join(dir, name), '');
  }
  const lines = (name) =>
    readFileSync(path.join(dir, name), 'utf8').split('\n').filter(Boolean);
  return {
    log: () => lines('log'),
    published: () => lines('registry').length,
    reads: () => lines('reads'),
    run: (codes) => {
      writeFileSync(path.join(dir, 'codes'), String(codes));
      return execFileSync(
        'zsh',
        [
          '-c',
          `${stubs(dir)}\nsource ${publisher}; echo "rc=$? leaked=$npm_config_userconfig$options[pipefail]"`,
        ],
        { encoding: 'utf8' },
      );
    },
    sessionKept: () => existsSync(path.join(dir, 'npmrc')),
    // Turns on one of the stubs' failures: 'refuse', 'reused' or 'throttled'.
    set: (failure) => writeFileSync(path.join(dir, failure), ''),
  };
};

describe('release publish script', () => {
  afterEach(() => {
    for (const dir of sandboxes.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it('publishes all nine packages with one login, then logs out', () => {
    const box = sandbox();
    expect(box.run(11)).toContain('rc=0 leaked=off');
    expect(box.published()).toBe(9);
    expect(box.log()).toEqual(['login', 'logout']);
    expect(box.sessionKept()).toBe(false);
    // Everything is live now, so another run needs no code at all.
    expect(box.run(0)).toContain('rc=0');
  });

  it('reads the seed from 1Password once for the whole release', () => {
    const box = sandbox();
    box.run(10);
    expect(
      box.reads().filter((field) => field.startsWith('TOTP_')),
    ).toHaveLength(1);
    expect(box.reads()).not.toContain('totp');
  });

  it('stops before any login when 1Password is throttled', () => {
    const box = sandbox();
    box.set('throttled');
    expect(box.run(10)).toContain('rc=3');
    expect(box.reads()).toHaveLength(1);
    expect(box.log()).toEqual([]);
    expect(box.published()).toBe(0);
  });

  it('keeps the npm session when no code can be made, so the next run resumes', () => {
    const box = sandbox();
    // One code checks the seed, one logs in, two publish.
    expect(box.run(4)).toContain('rc=1');
    expect(box.published()).toBe(2);
    expect(box.sessionKept()).toBe(true);
    expect(box.run(8)).toContain('rc=0');
    expect(box.published()).toBe(9);
    expect(box.log()).toEqual(['login', 'logout']);
  });

  it('tries the next code when npm refuses a used one', () => {
    const box = sandbox();
    box.set('reused');
    const out = box.run(12);
    expect(out).toContain('npm refused the code for mikey-pro');
    expect(out).toContain('rc=0');
    expect(box.published()).toBe(9);
  });

  it('logs out and reports a refused publish as a real failure', () => {
    const box = sandbox();
    box.set('refuse');
    expect(box.run(10)).toContain('rc=1');
    expect(box.published()).toBe(0);
    expect(box.sessionKept()).toBe(false);
  });
});
