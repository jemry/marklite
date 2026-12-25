#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "🔍 [1/5] 隐私与敏感信息扫描..."
SCAN_DIRS=("native" "web/src" "web/e2e" "docs" "scripts" "README.md" "AGENTS.md")
SECRET_PATTERN='(sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY|/Users/[a-zA-Z0-9._-]+/)'
if grep -rnE "$SECRET_PATTERN" "${SCAN_DIRS[@]}" --exclude="precommit_check.sh" 2>/dev/null; then
  echo "❌ 拦截：检测到疑似密钥、私钥或本机绝对路径，请清理后再提交！"
  exit 1
fi
echo "   ✓ 未发现密钥或个人路径泄漏"

echo "📜 [2/5] 开源合规性检查..."
if [ ! -f "$ROOT/LICENSE" ]; then
  echo "❌ 拦截：根目录缺少 LICENSE 文件！"
  exit 1
fi
echo "   ✓ LICENSE 合规检查通过"

echo "📘 [3/5] TypeScript 严格类型检查..."
(cd "$ROOT/web" && npx tsc --noEmit)
echo "   ✓ TypeScript 类型检查通过"

echo "🧪 [4/5] 运行 Vitest 单元测试..."
(cd "$ROOT/web" && npm test)
echo "   ✓ 单元测试全部通过"

echo "🦅 [5/5] Swift 原生层语法校验..."
if command -v swiftc >/dev/null 2>&1; then
  MIN_MACOS="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$ROOT/native/Info.plist" 2>/dev/null || echo '13.0')"
  for ARCH in arm64 x86_64; do
    swiftc -typecheck -parse-as-library \
      -target "${ARCH}-apple-macos${MIN_MACOS}" \
      -framework AppKit \
      -framework WebKit \
      -framework UniformTypeIdentifiers \
      "$ROOT/native/Sources/MarkLite/FileTimes.swift" \
      "$ROOT/native/Sources/MarkLite/UpdateChecker.swift" \
      "$ROOT/native/Sources/MarkLite/ChmLzx.swift" \
      "$ROOT/native/Sources/MarkLite/ChmFile.swift" \
      "$ROOT/native/Sources/MarkLite/ChmBookshelf.swift" \
      "$ROOT/native/Sources/MarkLite/WebBridge.swift" \
      "$ROOT/native/Sources/MarkLite/MainWindowController.swift" \
      "$ROOT/native/Sources/MarkLite/main.swift"
  done
  echo "   ✓ Swift 语法检查通过 (arm64 + x86_64, macOS ${MIN_MACOS}+)"
else
  echo "   ⚠ 非 macOS 环境，跳过 swiftc 检查"
fi

echo "✅ 全部提交前检查通过！"
