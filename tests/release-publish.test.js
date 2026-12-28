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
// login, and `secret` hands out `codes` one-time codes before it answers like a throttled 1Password.
const stubs = (dir) => `
  unset npm_config_userconfig # npx sets one
  export MP_NPM_SESSION=${dir}/npmrc
  _MP_OTP_SLEEP=0
  secret() {
    [[ $2 == totp ]] || { echo stub; return 0; }
    local left=$(<${dir}/codes)
    (( left > 0 )) || { echo "STOP retry before 09:00" >&2; return 3; }
    echo $(( left - 1 )) > ${dir}/codes
    echo $(( 100000 + left ))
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
        [[ -e ${dir}/refuse ]] && return 1
        local line=\${(M)\${(f)"$(<package.json)"}:#  \\"name\\":*}
        echo "\${\${line#*: \\"}%\\",}@$_mp_ver" >> ${dir}/registry ;;
    esac
  }
`;

const sandboxes = [];

const sandbox = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'publish-'));
  sandboxes.push(dir);
  for (const name of ['log', 'registry']) {
    writeFileSync(path.join(dir, name), '');
  }
  const lines = (name) =>
    readFileSync(path.join(dir, name), 'utf8').split('\n').filter(Boolean);
  return {
    log: () => lines('log'),
    published: () => lines('registry').length,
    refuse: () => writeFileSync(path.join(dir, 'refuse'), ''),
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
    expect(box.run(10)).toContain('rc=0 leaked=off');
    expect(box.published()).toBe(9);
    expect(box.log()).toEqual(['login', 'logout']);
    expect(box.sessionKept()).toBe(false);
    // Everything is live now, so another run needs no code at all.
    expect(box.run(0)).toContain('rc=0');
  });

  it('keeps the npm session when codes run out, so the next run spends every code on a package', () => {
    const box = sandbox();
    expect(box.run(3)).toContain('rc=3');
    expect(box.published()).toBe(2);
    expect(box.sessionKept()).toBe(true);
    expect(box.run(7)).toContain('rc=0');
    expect(box.published()).toBe(9);
    expect(box.log()).toEqual(['login', 'logout']);
  });

  it('logs out and reports a refused publish as a real failure', () => {
    const box = sandbox();
    box.refuse();
    expect(box.run(10)).toContain('rc=1');
    expect(box.published()).toBe(0);
    expect(box.sessionKept()).toBe(false);
  });
});
