#!/usr/bin/env bash
# Builds "Church Dashboard.app" and a .dmg. Runs on macOS (Xcode command-line tools + Bun + Node).
#
#   macos/build-app.sh                 # ad-hoc signed (users click "Open Anyway" once)
#   CODESIGN_IDENTITY="Developer ID Application: …" macos/build-app.sh   # signed for distribution
#
# With a Developer ID identity, the apps and disk images are also notarized by Apple (opens with a
# double-click, no Gatekeeper warning) when notary credentials are set, either an App Store
# Connect API key (NOTARY_KEY_PATH, NOTARY_KEY_ID, NOTARY_ISSUER_ID) or an Apple ID
# (NOTARY_APPLE_ID, NOTARY_PASSWORD = app-specific password, NOTARY_TEAM_ID).
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION="${VERSION:-$(node -p "require('./package.json').version")}"
BUILD="${BUILD_NUMBER:-$(git rev-list --count HEAD 2>/dev/null || echo 1)}"
# In-app updates read releases from here (see macos/App/Updater.swift). Forks get their own repo's releases.
UPDATE_FEED="${UPDATE_FEED:-https://github.com/${GITHUB_REPOSITORY:-JThunder99/church-dashboard}/releases}"
RELEASE_TAG="${RELEASE_TAG:-v$VERSION}"
OUT="build/macos"
APP="$OUT/Church Dashboard.app"
DMG="$OUT/Church-Dashboard-$VERSION.dmg"

echo "==> Building Church Dashboard $VERSION ($BUILD)"

NOTARIZE=0
# How long to wait for Apple per submission, and whether a slow or failed notarization stops the
# build. Stable releases require it; Testing builds can go out signed but not notarized (in-app
# updates verify the signature themselves; only a fresh download needs "Open Anyway" once).
NOTARY_TIMEOUT="${NOTARY_TIMEOUT:-40m}"
NOTARY_REQUIRED="${NOTARY_REQUIRED:-1}"
NOTARIZED=0
if [[ -n "${CODESIGN_IDENTITY:-}" ]]; then
  if [[ -n "${NOTARY_KEY_PATH:-}" && -n "${NOTARY_KEY_ID:-}" && -n "${NOTARY_ISSUER_ID:-}" ]]; then
    NOTARY_AUTH=(--key "$NOTARY_KEY_PATH" --key-id "$NOTARY_KEY_ID" --issuer "$NOTARY_ISSUER_ID"); NOTARIZE=1
  elif [[ -n "${NOTARY_APPLE_ID:-}" && -n "${NOTARY_PASSWORD:-}" && -n "${NOTARY_TEAM_ID:-}" ]]; then
    NOTARY_AUTH=(--apple-id "$NOTARY_APPLE_ID" --password "$NOTARY_PASSWORD" --team-id "$NOTARY_TEAM_ID"); NOTARIZE=1
  else
    echo "!! Signing with $CODESIGN_IDENTITY but no notary credentials: the apps won't be notarized"
  fi
fi

# Sends a .zip or .dmg to Apple's notary service, waits, and fails the build if it's rejected.
notarize() {
  local file="$1" out
  echo "    notarizing $(basename "$file")…"
  out=$(xcrun notarytool submit "$file" "${NOTARY_AUTH[@]}" --wait --timeout "$NOTARY_TIMEOUT" --output-format json) || true
  echo "$out"
  if ! grep -q '"status" *: *"Accepted"' <<<"$out"; then
    local id; id=$(sed -nE 's/.*"id" *: *"([^"]+)".*/\1/p' <<<"$out" | head -1)
    [[ -n "$id" ]] && xcrun notarytool log "$id" "${NOTARY_AUTH[@]}" || true
    echo "!! Notarization failed for $file"; return 1
  fi
}


rm -rf "$OUT"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources/server"

echo "==> Web app"
npm run build --workspace web
cp -R web/dist "$APP/Contents/Resources/web"

echo "==> Server (Apple Silicon + Intel)"
bun build server/src/index.ts --compile --minify --target=bun-darwin-arm64 --outfile "$APP/Contents/Resources/server/church-dashboard-server-arm64"
bun build server/src/index.ts --compile --minify --target=bun-darwin-x64-baseline --outfile "$APP/Contents/Resources/server/church-dashboard-server-x64"

echo "==> Menu-bar app (universal)"
SWIFT_SOURCES=(macos/App/main.swift macos/App/Updater.swift macos/App/Display.swift)
swiftc -O -target arm64-apple-macos13  -o "$OUT/app-arm64" "${SWIFT_SOURCES[@]}"
swiftc -O -target x86_64-apple-macos13 -o "$OUT/app-x64"   "${SWIFT_SOURCES[@]}"
lipo -create -output "$APP/Contents/MacOS/Church Dashboard" "$OUT/app-arm64" "$OUT/app-x64"
rm "$OUT/app-arm64" "$OUT/app-x64"

sed -e "s|__VERSION__|$VERSION|" -e "s|__BUILD__|$BUILD|" -e "s|__UPDATE_FEED__|$UPDATE_FEED|" macos/App/Info.plist > "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist"

echo "==> Icon"
ICONSET="$OUT/AppIcon.iconset"
mkdir -p "$ICONSET"
for s in 16 32 128 256 512; do
  sips -z $s $s macos/AppIcon.png --out "$ICONSET/icon_${s}x${s}.png" >/dev/null
  sips -z $((s*2)) $((s*2)) macos/AppIcon.png --out "$ICONSET/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$ICONSET" -o "$APP/Contents/Resources/AppIcon.icns"
rm -rf "$ICONSET"

echo "==> Signing"
if [[ -n "${CODESIGN_IDENTITY:-}" ]]; then
  SIGN=(codesign --force --timestamp --options runtime --entitlements macos/entitlements.plist --sign "$CODESIGN_IDENTITY")
else
  SIGN=(codesign --force --sign -)   # ad-hoc
fi
"${SIGN[@]}" "$APP/Contents/Resources/server/"church-dashboard-server-*
"${SIGN[@]}" "$APP"
codesign --verify --deep --strict "$APP"
# ---------------------------------------------------------------------------------------------
# Church Dashboard Display: the viewer-only app for TV Macs. No server, no web files: it shows
# the dashboard from the Mac that runs Church Dashboard.
VAPP="$OUT/Church Dashboard Display.app"
VDMG="$OUT/Church-Dashboard-Display-$VERSION.dmg"
VZIP="Church-Dashboard-Display-$VERSION.zip"
echo "==> Display app (universal)"
mkdir -p "$VAPP/Contents/MacOS" "$VAPP/Contents/Resources"
VIEWER_SOURCES=(macos/Viewer/main.swift macos/App/Display.swift macos/App/Updater.swift)
# macOS 12 (Monterey) and later: display Macs are often older Mac minis.
swiftc -O -target arm64-apple-macos12  -o "$OUT/viewer-arm64" "${VIEWER_SOURCES[@]}"
swiftc -O -target x86_64-apple-macos12 -o "$OUT/viewer-x64"   "${VIEWER_SOURCES[@]}"
lipo -create -output "$VAPP/Contents/MacOS/Church Dashboard Display" "$OUT/viewer-arm64" "$OUT/viewer-x64"
rm "$OUT/viewer-arm64" "$OUT/viewer-x64"
sed -e "s|__VERSION__|$VERSION|" -e "s|__BUILD__|$BUILD|" -e "s|__UPDATE_FEED__|$UPDATE_FEED|" macos/Viewer/Info.plist > "$VAPP/Contents/Info.plist"
plutil -lint "$VAPP/Contents/Info.plist"
cp "$APP/Contents/Resources/AppIcon.icns" "$VAPP/Contents/Resources/AppIcon.icns"
"${SIGN[@]}" "$VAPP"
codesign --verify --deep --strict "$VAPP"

# Both apps go to Apple in one submission (one wait instead of two), then get their tickets.
if [[ "$NOTARIZE" == 1 ]]; then
  echo "==> Notarizing both apps"
  NDIR="$OUT/notarize-apps"
  rm -rf "$NDIR"; mkdir -p "$NDIR/apps"
  ditto "$APP" "$NDIR/apps/$(basename "$APP")"
  ditto "$VAPP" "$NDIR/apps/$(basename "$VAPP")"
  ditto -c -k --keepParent "$NDIR/apps" "$NDIR/apps.zip"
  if notarize "$NDIR/apps.zip"; then
    xcrun stapler staple "$APP"
    xcrun stapler staple "$VAPP"
    NOTARIZED=1
  elif [[ "$NOTARY_REQUIRED" == 1 ]]; then
    exit 1
  else
    echo "!! Apple didn't notarize the apps in time: publishing them signed but not notarized"
  fi
  rm -rf "$NDIR"
fi

# In-app update packages: the stapled apps, zipped, with a manifest each.
package() { # app, zip name, manifest name
  ditto -c -k --keepParent "$1" "$OUT/$2"
  local sha; sha=$(shasum -a 256 "$OUT/$2" | cut -d' ' -f1)
  cat > "$OUT/$3" <<JSON
{
  "version": "$VERSION",
  "build": $BUILD,
  "url": "$UPDATE_FEED/download/$RELEASE_TAG/$2",
  "sha256": "$sha",
  "notesUrl": "$UPDATE_FEED/tag/$RELEASE_TAG"
}
JSON
  cat "$OUT/$3"
}
echo "==> Update packages"
ZIP="Church-Dashboard-$VERSION.zip"
package "$APP" "$ZIP" update.json
package "$VAPP" "$VZIP" update-display.json

echo "==> Disk images"
make_dmg() { # app, dmg, volume name
  local stage="$OUT/dmg-stage"
  rm -rf "$stage"; mkdir -p "$stage"
  cp -R "$1" "$stage/"
  ln -s /Applications "$stage/Applications"
  hdiutil create -volname "$3" -srcfolder "$stage" -ov -format UDZO "$2" >/dev/null
  rm -rf "$stage"
  if [[ -n "${CODESIGN_IDENTITY:-}" ]]; then codesign --force --sign "$CODESIGN_IDENTITY" "$2"; fi
}
make_dmg "$APP" "$DMG" "Church Dashboard"
make_dmg "$VAPP" "$VDMG" "Church Dashboard Display"

# Both disk images are notarized at the same time (only when the apps inside were).
if [[ "$NOTARIZED" == 1 ]]; then
  echo "==> Notarizing both disk images"
  notarize "$DMG" > "$OUT/notarize-dmg.log" 2>&1 & P1=$!
  notarize "$VDMG" > "$OUT/notarize-vdmg.log" 2>&1 & P2=$!
  S1=0; S2=0
  wait "$P1" || S1=$?
  wait "$P2" || S2=$?
  cat "$OUT/notarize-dmg.log" "$OUT/notarize-vdmg.log"
  rm -f "$OUT/notarize-dmg.log" "$OUT/notarize-vdmg.log"
  if [[ $S1 == 0 && $S2 == 0 ]]; then
    xcrun stapler staple "$DMG"
    xcrun stapler staple "$VDMG"
  elif [[ "$NOTARY_REQUIRED" == 1 ]]; then
    echo "!! Disk image notarization failed"; exit 1
  else
    echo "!! Apple didn't notarize the disk images in time: publishing them signed but not notarized"
    NOTARIZED=0
  fi
fi

du -sh "$APP" "$DMG" "$OUT/$ZIP" "$VAPP" "$VDMG" "$OUT/$VZIP"
if [[ "$NOTARIZED" == 1 ]]; then
  echo "==> Gatekeeper check"
  spctl --assess --type execute --verbose "$APP" "$VAPP"
  spctl --assess --type open --context context:primary-signature --verbose "$DMG" "$VDMG"
fi
echo "==> Done: $DMG, $VDMG"
