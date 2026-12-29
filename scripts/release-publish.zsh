#!/usr/bin/env zsh
# Publish the nine mikey-pro npm packages for the version already merged to main, then PyPI.
#
# Run it SOURCED from an agent's zsh (so the `secret` shell function exists):
#   source scripts/release-publish.zsh
# A bash subprocess hits the bare `secret` binary, which refuses once the 1Password daily quota is spent.
#
# npm account 2FA is "auth and writes": every publish needs a fresh single-use code, and the login
# needs one too. The TOTP seed is read from 1Password once per run and the codes are computed locally
# (release-otp.zsh), so a release costs one request (plus username and password when their local cache
# has expired). No password, seed or code is ever printed, written to disk or passed as an argument.
# Stored npm tokens have been dead since 2026-07, so this uses the legacy login path, then logs out.
#
# When no code can be computed partway, the npm session is KEPT (its own userconfig, mode 600; it still
# cannot publish without a code): run the script again. Returns 0 = all published, 3 = 1Password
# throttled, run again later, 1 = a real failure.
#
# Prereq: the bump PR is merged and your checkout is main at that commit; tests were run before.
#
# The body is a function so that sourcing it leaves no option or npm setting behind in the calling shell.
() {
  emulate -L zsh
  setopt pipefail

  _mp_root=${${(%):-%x}:A:h:h}
  _mp_ver=$(node -p "require('$_mp_root/configs/package.json').version")
  _mp_pkgs=(configs configs/eslint-config configs/eslint-config-angular configs/eslint-config-react \
    configs/eslint-config-svelte configs/eslint-config-vue configs/prettier-config configs/stylelint-config configs/ruff-config)
  source "$_mp_root/scripts/release-otp.zsh"

  typeset -A _mp_names # package folder -> npm name
  _mp_names=($(cd "$_mp_root" && node -p 'process.argv.slice(1).map((dir) => `${dir} ${require(`./${dir}/package.json`).name}`).join("\n")' $_mp_pkgs)) || return 1

  local -x npm_config_userconfig=${MP_NPM_SESSION:-$HOME/.cache/mikey-pro-release/npmrc}
  ( umask 077; mkdir -p "${npm_config_userconfig:h}" && touch "$npm_config_userconfig" ) || return 1

  _mp_published() { [[ $(npm view "$1@$_mp_ver" version 2>/dev/null) == $_mp_ver ]]; }
  _mp_logout() { npm logout >/dev/null 2>&1; rm -f "$npm_config_userconfig"; }

  _mp_todo=()
  for _mp_p in $_mp_pkgs; do
    _mp_name=$_mp_names[$_mp_p]
    if _mp_published "$_mp_name"; then echo "skip $_mp_name (already published)"; else _mp_todo+=("$_mp_p"); fi
  done
  (( $#_mp_todo )) || { _mp_logout; echo "all nine npm packages are at $_mp_ver"; return 0; }

  local _mp_seed # read by the helpers; gone when this function returns
  _mp_load_seed || return $?

  # Returns 2 when npm refused the code (already used), so the next window's code is worth one try.
  _mp_login() {
    local out
    _mp_fresh_otp || { echo "no fresh code for the login"; return 1; }
    out=$(NPM_USER=$(secret npmjs.com username) NPM_PW=$(secret npmjs.com password) NPM_OTP=$REPLY \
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
      exit 0' 2>&1)
    npm whoami >/dev/null 2>&1 && return 0
    _mp_otp_refused "${out//$'\r'/}" && return 2
    return 1
  }

  if ! npm whoami >/dev/null 2>&1; then
    _mp_login
    _mp_rc=$?
    if (( _mp_rc == 2 )); then _mp_login; _mp_rc=$?; fi
    (( _mp_rc == 0 )) || { echo "npm login failed"; return 1; }
  fi
  echo "logged in to npm; publishing $_mp_ver"

  for _mp_p in $_mp_todo; do
    _mp_name=$_mp_names[$_mp_p]
    for _mp_try in 1 2; do
      _mp_fresh_otp || { echo "no fresh code for $_mp_name; run again, the npm session is kept"; return 1; }
      # The code goes in the environment, not in the arguments `ps` shows.
      _mp_out=$(cd "$_mp_root/$_mp_p" && npm_config_otp=$REPLY npm publish --access public 2>&1)
      _mp_rc=$?
      print -r -- "$_mp_out" | tail -2
      (( _mp_rc && _mp_try == 1 )) && _mp_otp_refused "$_mp_out" || break
      echo "npm refused the code for $_mp_name, trying the next one"
    done
    (( _mp_rc == 0 )) || { echo "publish failed: $_mp_name"; _mp_logout; return 1; }
    _mp_published "$_mp_name" && echo "ok $_mp_name@$_mp_ver" || echo "NOT visible yet: $_mp_name"
  done
  _mp_logout
  echo "npm done; now: (cd $_mp_root && npm run publish:ruff:pypi), then tag v$_mp_ver and GitHub release"
}
