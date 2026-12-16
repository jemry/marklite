#!/bin/bash
# Native check: saving keeps a file's creation date (compiles the real FileTimes.swift, Foundation only).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$(mktemp -d)"
trap 'rm -rf "$OUT"' EXIT
swiftc -parse-as-library \
  "$ROOT/native/Sources/MarkLite/FileTimes.swift" \
  "$ROOT/native/Tests/FileTimesCheck.swift" \
  -o "$OUT/file_times_check"
"$OUT/file_times_check"
