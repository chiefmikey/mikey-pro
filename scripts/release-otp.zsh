# Fresh npm one-time code helper for release-publish.zsh. Sourced, never run directly.
#
# `secret` exits 3 when 1Password is throttled or its state is unknown, and prints a "retry before HH:MM"
# line on stderr. Looping on that burns minutes and buries the real signal (866 refused reads in one night
# on 2026-12-08), so exit 3 stops at once. The only retry left is the one it is for: a valid code equal to
# the previous one, meaning the 30 s window has not rolled yet (at most 12 tries, 3 s apart).
#
# Sets REPLY to the code and returns 0. Returns 3 when throttled, 1 when no fresh code arrived.
_mp_last_otp=${_mp_last_otp:-}

_mp_fresh_otp() {
  local code rc errfile tries=0
  errfile=$(mktemp) || return 1
  while (( tries < 12 )); do
    code=$(secret npmjs.com totp 2>$errfile)
    rc=$?
    if (( rc == 3 )); then
      echo "1Password is throttled, not retrying: $(tail -n 1 $errfile)"
      rm -f $errfile
      return 3
    fi
    if (( rc == 0 )) && [[ -n $code && $code != $_mp_last_otp ]]; then
      _mp_last_otp=$code; REPLY=$code
      rm -f $errfile
      return 0
    fi
    (( tries++ ))
    sleep ${_MP_OTP_SLEEP:-3}
  done
  rm -f $errfile
  return 1
}
