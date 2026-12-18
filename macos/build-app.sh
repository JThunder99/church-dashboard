#!/usr/bin/env bash
# Builds "Church Dashboard.app" and a .dmg. Runs on macOS (Xcode command-line tools + Bun + Node).
#
#   macos/build-app.sh                 # ad-hoc signed (users click "Open Anyway" once)
#   CODESIGN_IDENTITY="Developer ID Application: …" macos/build-app.sh   # signed for distribution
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

echo "==> Update package"
ZIP="Church-Dashboard-$VERSION.zip"
ditto -c -k --keepParent "$APP" "$OUT/$ZIP"
SHA=$(shasum -a 256 "$OUT/$ZIP" | cut -d' ' -f1)
cat > "$OUT/update.json" <<JSON
{
  "version": "$VERSION",
  "build": $BUILD,
  "url": "$UPDATE_FEED/download/$RELEASE_TAG/$ZIP",
  "sha256": "$SHA",
  "notesUrl": "$UPDATE_FEED/tag/$RELEASE_TAG"
}
JSON
cat "$OUT/update.json"

echo "==> Disk image"
STAGE="$OUT/dmg"
mkdir -p "$STAGE"
cp -R "$APP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "Church Dashboard" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
rm -rf "$STAGE"
[[ -n "${CODESIGN_IDENTITY:-}" ]] && codesign --force --sign "$CODESIGN_IDENTITY" "$DMG"

du -sh "$APP" "$DMG" "$OUT/$ZIP"

# ---------------------------------------------------------------------------------------------
# Church Dashboard Display: the viewer-only app for TV Macs. No server, no web files: it shows
# the dashboard from the Mac that runs Church Dashboard.
VAPP="$OUT/Church Dashboard Display.app"
VDMG="$OUT/Church-Dashboard-Display-$VERSION.dmg"
VZIP="Church-Dashboard-Display-$VERSION.zip"
echo "==> Display app (universal)"
mkdir -p "$VAPP/Contents/MacOS" "$VAPP/Contents/Resources"
VIEWER_SOURCES=(macos/Viewer/main.swift macos/App/Display.swift macos/App/Updater.swift)
swiftc -O -target arm64-apple-macos13  -o "$OUT/viewer-arm64" "${VIEWER_SOURCES[@]}"
swiftc -O -target x86_64-apple-macos13 -o "$OUT/viewer-x64"   "${VIEWER_SOURCES[@]}"
lipo -create -output "$VAPP/Contents/MacOS/Church Dashboard Display" "$OUT/viewer-arm64" "$OUT/viewer-x64"
rm "$OUT/viewer-arm64" "$OUT/viewer-x64"
sed -e "s|__VERSION__|$VERSION|" -e "s|__BUILD__|$BUILD|" -e "s|__UPDATE_FEED__|$UPDATE_FEED|" macos/Viewer/Info.plist > "$VAPP/Contents/Info.plist"
plutil -lint "$VAPP/Contents/Info.plist"
cp "$APP/Contents/Resources/AppIcon.icns" "$VAPP/Contents/Resources/AppIcon.icns"
"${SIGN[@]}" "$VAPP"
codesign --verify --deep --strict "$VAPP"
ditto -c -k --keepParent "$VAPP" "$OUT/$VZIP"
VSHA=$(shasum -a 256 "$OUT/$VZIP" | cut -d' ' -f1)
cat > "$OUT/update-display.json" <<JSON
{
  "version": "$VERSION",
  "build": $BUILD,
  "url": "$UPDATE_FEED/download/$RELEASE_TAG/$VZIP",
  "sha256": "$VSHA",
  "notesUrl": "$UPDATE_FEED/tag/$RELEASE_TAG"
}
JSON
cat "$OUT/update-display.json"
mkdir -p "$STAGE"
cp -R "$VAPP" "$STAGE/"
ln -s /Applications "$STAGE/Applications"
hdiutil create -volname "Church Dashboard Display" -srcfolder "$STAGE" -ov -format UDZO "$VDMG" >/dev/null
rm -rf "$STAGE"
[[ -n "${CODESIGN_IDENTITY:-}" ]] && codesign --force --sign "$CODESIGN_IDENTITY" "$VDMG"

du -sh "$VAPP" "$VDMG" "$OUT/$VZIP"
echo "==> Done: $DMG, $VDMG"
