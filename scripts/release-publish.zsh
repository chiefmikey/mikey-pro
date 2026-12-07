#!/usr/bin/env zsh
# Publish the nine mikey-pro npm packages for the version already merged to main, then PyPI.
#
# Run it SOURCED from an agent's zsh (so the `secret` shell function exists):
#   source scripts/release-publish.zsh
# A bash subprocess hits the bare `secret` binary, which refuses once the 1Password daily quota is spent.
#
# npm account 2FA is "auth and writes": every publish needs a fresh single-use code, and the login
# needs one too. No secret is ever printed or written to disk. Stored npm tokens have been dead since
# 2026-07, so this uses the legacy login path, then logs out.
#
# Prereq: the bump PR is merged and your checkout is main at that commit; tests were run before.
emulate -L zsh
setopt pipefail

_mp_root=${${(%):-%x}:A:h:h}
_mp_ver=$(node -p "require('$_mp_root/configs/package.json').version")
_mp_pkgs=(configs configs/eslint-config configs/eslint-config-angular configs/eslint-config-react \
  configs/eslint-config-svelte configs/eslint-config-vue configs/prettier-config configs/stylelint-config configs/ruff-config)
_mp_last_otp=""

_mp_fresh_otp() {
  local code
  for _ in {1..40}; do
    code=$(secret npmjs.com totp 2>/dev/null)
    if [[ -n $code && $code != $_mp_last_otp ]]; then _mp_last_otp=$code; REPLY=$code; return 0; fi
    sleep 3
  done
  return 1
}

_mp_fresh_otp || { echo "no fresh code"; return 1; }
NPM_USER=$(secret npmjs.com username) NPM_PW=$(secret npmjs.com password) NPM_OTP=$REPLY \
expect -c '
  set timeout 60
  spawn npm login --auth-type=legacy
  expect {
    -re "Username:"        { send "$env(NPM_USER)\r"; exp_continue }
    -re "Password:"        { send "$env(NPM_PW)\r"; exp_continue }
    -re "(one-time|OTP)"   { send "$env(NPM_OTP)\r"; exp_continue }
    -re "Email"            { send "\r"; exp_continue }
    "Logged in"            { sleep 1 }
    timeout                { exit 2 }
  }
  exit 0' >/dev/null 2>&1
npm whoami >/dev/null 2>&1 || { echo "npm login failed"; return 1; }
echo "logged in to npm; publishing $_mp_ver"

for _mp_p in $_mp_pkgs; do
  _mp_name=$(node -p "require('$_mp_root/$_mp_p/package.json').name")
  if [[ $(npm view "$_mp_name@$_mp_ver" version 2>/dev/null) == $_mp_ver ]]; then echo "skip $_mp_name (already published)"; continue; fi
  _mp_fresh_otp || { echo "no fresh code"; npm logout >/dev/null 2>&1; return 1; }
  ( cd "$_mp_root/$_mp_p" && npm publish --access public --otp="$REPLY" 2>&1 | tail -2 ) || { echo "publish failed: $_mp_name"; npm logout >/dev/null 2>&1; return 1; }
  [[ $(npm view "$_mp_name@$_mp_ver" version 2>/dev/null) == $_mp_ver ]] && echo "ok $_mp_name@$_mp_ver" || { echo "NOT visible: $_mp_name"; }
done
npm logout >/dev/null 2>&1
echo "npm done; now: (cd $_mp_root && npm run publish:ruff:pypi), then tag v$_mp_ver and GitHub release"
