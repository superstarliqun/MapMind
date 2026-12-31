#!/bin/sh
# Build MapMind.app with CommandLineTools only (no Xcode required).
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="${1:-$ROOT/swiftui/build/MapMind.app}"
SDK="$(xcrun --show-sdk-path)"
ARCH="$(uname -m)"
SRC="$ROOT/swiftui/MapMind"

mkdir -p "$OUT/Contents/MacOS" "$OUT/Contents/Resources/Web"

swiftc -O \
  -target "$ARCH-apple-macosx13.0" \
  -sdk "$SDK" \
  -framework SwiftUI \
  -framework WebKit \
  -framework Network \
  -framework AppKit \
  -o "$OUT/Contents/MacOS/MapMind" \
  "$SRC/MapMindApp.swift" \
  "$SRC/BackendService.swift" \
  "$SRC/LocalFileServer.swift" \
  "$SRC/MapMindWebView.swift"

cp "$SRC/Info.plist" "$OUT/Contents/Info.plist"
cp "$ROOT/assets/icons/zhixu-icon.icns" "$OUT/Contents/Resources/AppIcon.icns"
(cd "$ROOT" && npm run build)
rm -rf "$OUT/Contents/Resources/Web"
mkdir -p "$OUT/Contents/Resources/Web"
cp -R "$ROOT/dist/." "$OUT/Contents/Resources/Web/"

codesign --force --deep --sign - "$OUT"
printf '已生成：%s\n' "$OUT"
