#!/bin/bash
# 跨平台编译 Windows 64 位原生桌面端（Edge WebView2，无需 CGO，可在 macOS/Linux/Windows 上运行）
set -euo pipefail
cd "$(dirname "$0")"

ROOT="$(cd ../.. && pwd)"
if [ -f "$ROOT/resources/index.html" ]; then
  mkdir -p assets
  cp "$ROOT/resources/index.html" assets/index.html
fi

echo "→ 运行 Go 引擎单元测试"
go test -v ./...

mkdir -p "$ROOT/dist"
OUT="$ROOT/dist/AI-Price-Hub-Windows-x64.exe"
echo "→ 编译 Windows x64 原生 GUI ($OUT)"
GOOS=windows GOARCH=amd64 CGO_ENABLED=0 \
  go build -trimpath -ldflags="-H=windowsgui -s -w" \
  -o "$OUT" .

ls -lh "$OUT"
echo "✓ Windows 端编译完成：$OUT"
