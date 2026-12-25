#!/bin/bash
# End-to-end check of the CHM viewer inside the real MarkLite window (web page, bridge,
# mlchm:// scheme, viewer), then a second launch to see the tab come back from the session.
#
#   CHM_SAMPLE=/path/to/book.chm   required
#   CHM_SHOT=/path/out.png         keep a picture of the viewer (default: a temporary file)
#
# The app is built from the app's own sources with a test entry point instead of main.swift and
# runs with MARKLITE_CONFIG_DIR set to a throwaway directory, so ~/.marklite is never touched.
# A MarkLite window appears on screen for a few seconds during each launch.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
: "${CHM_SAMPLE:?需要 CHM_SAMPLE=/path/to/book.chm}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
SHOT="${CHM_SHOT:-$WORK/chm-viewer.png}"

(cd "$ROOT/web" && npm run build > /dev/null)

MIN_MACOS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$ROOT/native/Info.plist" 2>/dev/null || echo '13.0')"
SOURCES=()
for f in "$ROOT"/native/Sources/MarkLite/*.swift; do
  [ "$(basename "$f")" = "main.swift" ] || SOURCES+=("$f")
done
cd "$ROOT"
swiftc -O -parse-as-library \
  -target "$(uname -m)-apple-macos${MIN_MACOS}" \
  -framework AppKit -framework WebKit -framework UniformTypeIdentifiers \
  "${SOURCES[@]}" "$ROOT/native/Tests/ChmAppCheck.swift" \
  -o "$WORK/chm_app_check"

echo "第一次启动：打开帮助文档并操作阅读器"
MARKLITE_CONFIG_DIR="$WORK/config" CHM_SAMPLE="$CHM_SAMPLE" CHM_SHOT="$SHOT" \
  MARKLITE_CHM_EXPORT_DIR="$WORK/export" "$WORK/chm_app_check"
echo "第二次启动：标签页应从会话里恢复"
MARKLITE_CONFIG_DIR="$WORK/config" CHM_SAMPLE="$CHM_SAMPLE" CHM_RESTORE=1 "$WORK/chm_app_check"
echo "画面：$SHOT"
