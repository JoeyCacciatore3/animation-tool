#!/usr/bin/env bash
# Opens the animation tool as its own window and stops everything when that window closes: the dev server (Vite with
# the file API — the only server the tool has) runs in a session of its own, the window is Chrome in app mode
# with a profile of its own (a separate Chrome process that ends with its last window, apart from Joey's browsing),
# and when Chrome exits every process in the server's session is stopped. A session, not a process group: pnpm puts
# each script it runs in a group of its own (measured, pnpm 12), but all stay in the session setsid made. A second launch while one is open brings its window
# forward instead of starting another. Log: ~/.cache/animation-tool/launcher.log.
set -u

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
URL="http://127.0.0.1:5180/" # packages/app/vite.config.ts: host and strictPort
STATE="${XDG_STATE_HOME:-$HOME/.local/state}/animation-tool"
PROFILE="$STATE/browser-profile"
LOG="${XDG_CACHE_HOME:-$HOME/.cache}/animation-tool/launcher.log"
WINDOW_CLASS="animation-tool"
START_TIMEOUT_S=60 # first start after an install can compile for a while; a normal start takes about a second
STOP_GRACE_S=5     # time the server gets to exit on SIGTERM before SIGKILL

mkdir -p "$STATE" "$(dirname "$LOG")"
# A launcher started from the desktop has the session's PATH, which may not include pnpm's install folder.
export PATH="$HOME/.local/bin:$PATH"

say() {
  echo "$(date '+%F %T') $*" >>"$LOG"
}
tell() { # to Joey, as a desktop notification, and to the log
  say "$*"
  notify-send --app-name="Animation tool" "Animation tool" "$*" 2>/dev/null || true
}

# One at a time: the lock is held for as long as this launcher runs.
exec 9>"$STATE/launcher.lock"
if ! flock -n 9; then
  wmctrl -x -a "$WINDOW_CLASS" 2>/dev/null || tell "Already open."
  exit 0
fi

if curl -s -o /dev/null "$URL"; then
  tell "Something else is already serving $URL (a dev server left running?) — stop it, then open the tool again."
  exit 1
fi

say "starting the server in $REPO"
cd "$REPO" || exit 1
setsid pnpm dev >>"$LOG" 2>&1 </dev/null &
SERVER=$! # setsid makes it the leader of a new session: session $SERVER is every process it starts

stop_server() {
  pgrep -s "$SERVER" >/dev/null || return 0
  say "stopping the server (session $SERVER)"
  pkill -TERM -s "$SERVER"
  for _ in $(seq $((STOP_GRACE_S * 10))); do
    pgrep -s "$SERVER" >/dev/null || break
    sleep 0.1
  done
  if pgrep -s "$SERVER" >/dev/null; then
    pkill -KILL -s "$SERVER"
    say "server killed after ${STOP_GRACE_S} s"
  else
    say "server stopped"
  fi
}
trap stop_server EXIT
trap 'exit 130' INT TERM HUP

for _ in $(seq $((START_TIMEOUT_S * 10))); do
  curl -s -o /dev/null "$URL" && break
  if ! pgrep -s "$SERVER" >/dev/null; then
    tell "The server stopped while starting — see $LOG"
    exit 1
  fi
  sleep 0.1
done
if ! curl -s -o /dev/null "$URL"; then
  tell "The server didn't answer within ${START_TIMEOUT_S} s — see $LOG"
  exit 1
fi

say "server up; opening the window"
# Runs until the window is closed (its own profile, so it is its own browser process, not a tab in Joey's).
google-chrome \
  --user-data-dir="$PROFILE" \
  --app="$URL" \
  --class="$WINDOW_CLASS" \
  --no-first-run \
  --no-default-browser-check \
  >>"$LOG" 2>&1
say "window closed"
