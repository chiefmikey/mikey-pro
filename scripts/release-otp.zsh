# npm one-time code helpers for release-publish.zsh. Sourced, never run directly.
#
# One 1Password request per release: the TOTP seed is read once into a shell variable that the
# caller declares `local _mp_seed`, and every code after that is computed here (totp.mjs, seed on
# stdin). The seed is never exported, never an argument and never written to a cache file.
#
# `secret` exits 3 when 1Password is throttled or its state is unknown, and prints a "retry before HH:MM"
# line on stderr. Looping on that burns minutes and buries the real signal (866 refused reads in one night
# on 2026-12-08), so the seed is read once and a failure is never retried.
_mp_last_otp=${_mp_last_otp:-}
_mp_totp_js=${${(%):-%x}:A:h}/totp.mjs
# The id of the TOTP field, not its label: reading it by label ("totp", "one-time password")
# returns a code, by id it returns the seed. If the item is re-created, list the new id with
# `op_sdk_helper.py --fields <vault> npmjs.com` and set MP_NPM_TOTP_FIELD.
_mp_totp_field=${MP_NPM_TOTP_FIELD:-TOTP_rt52tgygu6dlozhrb75cqxitim}

# Prints "<code> <seconds left in its window>".
_mp_totp() { print -rn -- "$_mp_seed" | node "$_mp_totp_js" }

# Sets _mp_seed. Returns 3 when throttled, 1 when the value is not a usable seed.
_mp_load_seed() {
  setopt localoptions no_xtrace
  local rc errfile
  errfile=$(mktemp) || return 1
  # Both caches off (shell and SDK helper): the seed must not land on disk.
  _mp_seed=$(export OP_CACHE_DISABLE=1 HEY_OP_CACHE_DISABLED=1; secret npmjs.com "$_mp_totp_field" 2>$errfile)
  rc=$?
  if (( rc )); then
    echo "could not read the npm TOTP seed (exit $rc), not retrying: $(tail -n 3 $errfile)"
    rm -f $errfile
    (( rc == 3 )) && return 3
    return 1
  fi
  rm -f $errfile
  _mp_totp >/dev/null || return 1
}

# Sets REPLY to a code npm has not seen, with at least 5 s of its window left. npm refuses a
# reused code, so a second call in the same window waits for the next one.
_mp_fresh_otp() {
  setopt localoptions no_xtrace
  local out code left tries=0
  while (( tries < 3 )); do
    out=$(_mp_totp) || return 1
    code=${out%% *} left=${out##* }
    if [[ $code != $_mp_last_otp ]] && (( left >= 5 )); then
      _mp_last_otp=$code; REPLY=$code
      return 0
    fi
    sleep $left
    (( tries++ ))
  done
  return 1
}

# True when npm's error output says it refused the one-time code.
_mp_otp_refused() {
  print -r -- "$1" | grep -Eiq '^npm (error|ERR!).*(EOTP|one-time pass)'
}
