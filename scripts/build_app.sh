#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_DIR="$ROOT/build/MarkLite.app"
CONTENTS="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS/MacOS"
RES_DIR="$CONTENTS/Resources"

echo "[1/3] 构建 Web 编辑器资源..."
(cd "$ROOT/web" && npm run build)

echo "[2/3] 编译 macOS 原生 Swift 6 壳..."
rm -rf "$APP_DIR"
mkdir -p "$MACOS_DIR" "$RES_DIR/web"

swiftc -O -parse-as-library \
  -framework AppKit \
  -framework WebKit \
  -framework UniformTypeIdentifiers \
  "$ROOT/native/Sources/MarkLite/FileTimes.swift" \
  "$ROOT/native/Sources/MarkLite/WebBridge.swift" \
  "$ROOT/native/Sources/MarkLite/MainWindowController.swift" \
  "$ROOT/native/Sources/MarkLite/main.swift" \
  -o "$MACOS_DIR/MarkLite"

echo "[3/3] 打包 MarkLite.app..."
cp "$ROOT/native/Info.plist" "$CONTENTS/Info.plist"
if [ -f "$ROOT/native/Resources/AppIcon.icns" ]; then
  cp "$ROOT/native/Resources/AppIcon.icns" "$RES_DIR/AppIcon.icns"
fi
cp -R "$ROOT/web/dist/." "$RES_DIR/web/"

# Ad-hoc code sign so macOS Gatekeeper / LaunchServices accepts it smoothly
codesign --force --deep --sign - "$APP_DIR" >/dev/null 2>&1 || true

SIZE=$(du -sh "$APP_DIR" | awk '{print $1}')
echo "✅ 构建完成：$APP_DIR (体积: $SIZE)"
echo "   启动命令：open \"$APP_DIR\""
echo "   安装到应用程序：cp -R \"$APP_DIR\" /Applications/"
