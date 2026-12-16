#!/usr/bin/env bash
# Checks the built app on macOS:
#   1. each server binary starts and serves the dashboard
#   2. the app launches from ~/Applications and runs the server
#   3. an in-app update (started through the dashboard API) replaces and relaunches the app
#   4. quitting the app stops the server
#   5. display mode on a display-only Mac shows another Mac's dashboard and runs no server
set -euo pipefail
cd "$(dirname "$0")/.."
APP="build/macos/Church Dashboard.app"
RES="$APP/Contents/Resources"
BUNDLE_ID="app.churchdashboard.ChurchDashboard"
INSTALLED="$HOME/Applications/Church Dashboard.app"
TMP="$(mktemp -d)"
STEP="setup"
FEED_PID=""

on_error() {
  echo "!! Failed during: $STEP (exit $1)"
  for f in "$TMP"/*.log; do [[ -f "$f" ]] && { echo "--- $f"; cat "$f"; }; done
  [[ -f ~/Library/Logs/"Church Dashboard"/server.log ]] && { echo "--- app server.log"; tail -60 ~/Library/Logs/"Church Dashboard"/server.log; }
  [[ -f ~/Library/Application\ Support/"Church Dashboard"/updates/status.json ]] && { echo "--- updater status"; cat ~/Library/Application\ Support/"Church Dashboard"/updates/status.json; }
  ls -la "$HOME/Applications" || true
}
REMOTE_PID=""
cleanup() {
  [[ -n "$FEED_PID" ]] && kill "$FEED_PID" 2>/dev/null || true
  [[ -n "$REMOTE_PID" ]] && kill "$REMOTE_PID" 2>/dev/null || true
  defaults delete "$BUNDLE_ID" UpdateFeedBase 2>/dev/null || true
  defaults delete "$BUNDLE_ID" DisplayURL 2>/dev/null || true
  defaults delete "$BUNDLE_ID" DisplayMode 2>/dev/null || true
  rm -rf "$TMP"
}
trap 'on_error $?' ERR
trap cleanup EXIT

wait_for() { # url, seconds
  for _ in $(seq 1 "$2"); do curl -fsS "$1" >/dev/null 2>&1 && return 0; sleep 1; done
  return 1
}
app_info() { # python expression over d = /api/app JSON
  curl -fsS http://127.0.0.1:3000/api/app 2>/dev/null | python3 -c 'import json,sys; d=json.load(sys.stdin); print(eval(sys.argv[1]))' "$1" 2>/dev/null || true
}
wait_app_info() { # expression, expected, seconds
  for _ in $(seq 1 "$3"); do [[ "$(app_info "$1")" == "$2" ]] && return 0; sleep 1; done
  echo "!! timed out waiting for $1 == $2 (last: $(app_info "$1"))"; return 1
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

STEP="prepare update feed"
echo "==> Preparing a newer build on a local update feed"
CUR_BUILD=$(/usr/libexec/PlistBuddy -c "Print :CFBundleVersion" "$APP/Contents/Info.plist")
NEW_BUILD=$((CUR_BUILD + 1))
NEW="$TMP/new/Church Dashboard.app"
mkdir -p "$TMP/new" "$TMP/feed/latest/download"
ditto "$APP" "$NEW"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion $NEW_BUILD" -c "Set :CFBundleShortVersionString smoke-$NEW_BUILD" "$NEW/Contents/Info.plist"
codesign --force --sign - "$NEW"
(cd "$TMP/new" && ditto -c -k --keepParent "Church Dashboard.app" "$TMP/feed/update.zip")
SHA=$(shasum -a 256 "$TMP/feed/update.zip" | cut -d' ' -f1)
printf '{"version":"smoke-%s","build":%s,"url":"http://127.0.0.1:8765/update.zip","sha256":"%s"}\n' "$NEW_BUILD" "$NEW_BUILD" "$SHA" \
  > "$TMP/feed/latest/download/update.json"
python3 -m http.server 8765 --bind 127.0.0.1 --directory "$TMP/feed" >"$TMP/feed.log" 2>&1 &
FEED_PID=$!
wait_for http://127.0.0.1:8765/latest/download/update.json 10
defaults write "$BUNDLE_ID" UpdateFeedBase http://127.0.0.1:8765
defaults write "$BUNDLE_ID" UpdateChannel stable
defaults write "$BUNDLE_ID" HasLaunchedBefore -bool true  # don't open a browser on CI

STEP="launch app"
echo "==> Installing to ~/Applications and launching (build $CUR_BUILD)"
mkdir -p "$HOME/Applications"
rm -rf "$INSTALLED"
ditto "$APP" "$INSTALLED"
open "$INSTALLED"
wait_for http://127.0.0.1:3000/api/health 30
curl -fsS http://127.0.0.1:3000/api/branding; echo
test -d ~/Library/Application\ Support/"Church Dashboard"
pgrep -f church-dashboard-server >/dev/null
wait_app_info "(d['managed'], d['build'])" "(True, $CUR_BUILD)" 15

STEP="update via dashboard"
echo "==> Updating through the dashboard API"
AUTH='{"password":"smoke-test-pw"}'
TOKEN=$( (curl -fsS -X POST http://127.0.0.1:3000/api/admin/setup -H 'content-type: application/json' -d "$AUTH" 2>/dev/null \
  || curl -fsS -X POST http://127.0.0.1:3000/api/admin/login -H 'content-type: application/json' -d "$AUTH") \
  | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')
curl -fsS -X POST http://127.0.0.1:3000/api/app/update -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"action":"check"}' >/dev/null
wait_app_info "d.get('available', {}).get('build')" "$NEW_BUILD" 30
echo "    update found: build $NEW_BUILD"
curl -fsS -X POST http://127.0.0.1:3000/api/app/update -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{"action":"install"}' >/dev/null
wait_app_info "(d['build'], d['state'])" "($NEW_BUILD, 'idle')" 120
test "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleVersion' "$INSTALLED/Contents/Info.plist")" = "$NEW_BUILD"
test ! -e "$INSTALLED.old"
test ! -e "$HOME/Applications/.church-dashboard-update"
wait_for http://127.0.0.1:3000/api/health 30
echo "    relaunched as build $NEW_BUILD"

STEP="quit app"
echo "==> Quitting the app stops the server"
osascript -e 'quit app "Church Dashboard"'
for _ in $(seq 1 10); do pgrep -f church-dashboard-server >/dev/null || break; sleep 1; done
if pgrep -f church-dashboard-server >/dev/null; then echo "Server still running after quit"; exit 1; fi

STEP="display mode"
echo "==> Display-only Mac: shows another Mac's dashboard full screen, runs no server"
# Stand-in for the booth Mac: the bundled server on another port.
if [[ "$(uname -m)" == arm64 ]]; then ARCH=arm64; else ARCH=x64; fi
mkdir -p "$TMP/booth"
MOCK_DEVICES=1 PORT=3100 CHURCH_CONFIG="$TMP/booth/church.config.json" WEB_DIST="$INSTALLED/Contents/Resources/web" \
  "$INSTALLED/Contents/Resources/server/church-dashboard-server-$ARCH" >"$TMP/booth-server.log" 2>&1 &
REMOTE_PID=$!
wait_for http://127.0.0.1:3100/api/health 30
defaults write "$BUNDLE_ID" DisplayURL "127.0.0.1:3100"
defaults write "$BUNDLE_ID" DisplayMode -bool true
APP_LOG=~/Library/Logs/"Church Dashboard"/server.log
open "$INSTALLED"
for _ in $(seq 1 40); do grep -q "Display mode: dashboard loaded" "$APP_LOG" && break; sleep 1; done
grep -q "Display mode: dashboard loaded" "$APP_LOG"
grep -q "Display only: showing http://127.0.0.1:3100/" "$APP_LOG"
test "$(pgrep -f church-dashboard-server | wc -l | tr -d ' ')" = 1   # only the stand-in booth server
mkdir -p build/macos/screenshots
screencapture -x build/macos/screenshots/display-mode.png || echo "    (no screenshot: screen capture not allowed here)"
echo "    dashboard loaded full screen from the other Mac; no local server"
osascript -e 'quit app "Church Dashboard"'
kill "$REMOTE_PID" 2>/dev/null || true; REMOTE_PID=""
rm -rf "$INSTALLED"
echo "==> All smoke tests passed"
