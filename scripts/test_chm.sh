#!/bin/bash
# Native check for the CHM reader: compiles the real ChmLzx.swift and ChmFile.swift with
# native/Tests/ChmCheck.swift and runs it against streams and a book that the test builds itself.
#
#   CHM_SAMPLE=/path/to/book.chm          also decode a real book (and read its pages backwards)
#   CHM_GOLDEN_DIR=/path/to/unpacked/     ...comparing every file with a copy unpacked by another tool
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
swiftc -parse-as-library \
  "$ROOT/native/Sources/MarkLite/ChmLzx.swift" \
  "$ROOT/native/Sources/MarkLite/ChmFile.swift" \
  "$ROOT/native/Tests/ChmCheck.swift" \
  -o "$OUT/chm_check"
"$OUT/chm_check"
