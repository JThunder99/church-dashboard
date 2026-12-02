#!/usr/bin/env bash
# Checks the built app on macOS: runs each server binary, then launches the real app and waits for the dashboard.
set -euo pipefail
cd "$(dirname "$0")/.."
APP="build/macos/Church Dashboard.app"
RES="$APP/Contents/Resources"
TMP="$(mktemp -d)"
STEP="setup"
on_error() {
  echo "!! Failed during: $STEP (exit $1)"
  for f in "$TMP"/*.log; do [[ -f "$f" ]] && { echo "--- $f"; cat "$f"; }; done
  [[ -f ~/Library/Logs/"Church Dashboard"/server.log ]] && { echo "--- app server.log"; tail -50 ~/Library/Logs/"Church Dashboard"/server.log; }
}
trap 'on_error $?' ERR
trap 'rm -rf "$TMP"' EXIT

wait_for() { # url, seconds
  for _ in $(seq 1 "$2"); do curl -fsS "$1" >/dev/null 2>&1 && return 0; sleep 1; done
  return 1
}

test_server() { # label, seconds-to-wait, command...
  local label=$1 timeout=$2; shift 2
  STEP="server binary ($label)"
  echo "==> Server binary ($label)"
  CHURCH_CONFIG="$TMP/$label/church.config.json" WEB_DIST="$RES/web" MOCK_DEVICES=1 PORT=3999 "$@" >"$TMP/$label.log" 2>&1 &
  local pid=$!
  if ! wait_for http://127.0.0.1:3999/api/health "$timeout"; then
    echo "!! $label server did not answer; process $(kill -0 $pid 2>/dev/null && echo 'still running' || echo "exited ($(wait $pid; echo $?))")"
    cat "$TMP/$label.log"; kill $pid 2>/dev/null; exit 1
  fi
  curl -fsS http://127.0.0.1:3999/ | grep -q '<div id="root">'
  curl -fsS -X POST http://127.0.0.1:3999/api/admin/setup -H 'content-type: application/json' -d '{"password":"smoke-test-pw"}' | grep -q token
  test -f "$TMP/$label/church.secrets.json"
  kill $pid; wait $pid 2>/dev/null || true
  for _ in $(seq 1 10); do curl -fsS http://127.0.0.1:3999/api/health >/dev/null 2>&1 || break; sleep 0.5; done
  echo "    ok"
}

test_server arm64 20 "$RES/server/church-dashboard-server-arm64"
if arch -x86_64 /usr/bin/true 2>/dev/null; then
  # Rosetta translates the binary on first run, which can take a while on CI.
  test_server x64 120 arch -x86_64 "$RES/server/church-dashboard-server-x64"
else
  echo "==> Skipping Intel server test (Rosetta not installed on this machine)"
fi

STEP="launch app"
echo "==> Launching the app"
defaults write app.churchdashboard.ChurchDashboard HasLaunchedBefore -bool true  # don't open a browser on CI
open "$APP"
if ! wait_for http://127.0.0.1:3000/api/health 30; then
  echo "Dashboard did not start. Log:"; cat ~/Library/Logs/"Church Dashboard"/server.log || true; exit 1
fi
curl -fsS http://127.0.0.1:3000/api/branding
echo
test -d ~/Library/Application\ Support/"Church Dashboard"
pgrep -f church-dashboard-server >/dev/null

STEP="quit app"
echo "==> Quitting the app stops the server"
osascript -e 'quit app "Church Dashboard"'
for _ in $(seq 1 10); do pgrep -f church-dashboard-server >/dev/null || break; sleep 1; done
if pgrep -f church-dashboard-server >/dev/null; then echo "Server still running after quit"; exit 1; fi
echo "==> All smoke tests passed"
