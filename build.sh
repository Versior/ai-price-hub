#!/bin/bash
# AI Price Hub v5.0 (Rust + Tauri v2) 统一构建脚本
# 用法：
#   ./build.sh              编译 Rust + React 并打包当前平台安装包（macOS: .app/.dmg）
#   ./build.sh --install    编译后同步安装到 ~/Applications/AI 卡网聚合搜索.app 并刷新注册表
#   ./build.sh --test       运行前端类型检查 + Rust 单元测试
set -euo pipefail
cd "$(dirname "$0")"

export PATH="$HOME/.cargo/bin:$PATH"
unset CI

INSTALL=0
TEST_ONLY=0
for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    --test)    TEST_ONLY=1 ;;
  esac
done

echo "→ 运行 Rust 单元测试"
(cd src-tauri && cargo test)

if [ "$TEST_ONLY" -eq 1 ]; then
  echo "→ 运行前端类型检查"
  (cd ui && npx tsc --noEmit)
  echo "✓ 全部测试通过"
  exit 0
fi

echo "→ 构建 Rust + Tauri v2 发布包"
./ui/node_modules/.bin/tauri build

if [ "$INSTALL" -eq 1 ] && [ "$(uname)" = "Darwin" ]; then
  APP="AI 卡网聚合搜索.app"
  SRC="src-tauri/target/release/bundle/macos/$APP"
  DEST="$HOME/Applications/$APP"
  echo "→ 安装到 $DEST"
  pkill -f "$DEST/Contents/MacOS/" >/dev/null 2>&1 || true
  mkdir -p "$HOME/Applications"
  rm -rf "$DEST"
  ditto "$SRC" "$DEST"
  codesign --force --deep --sign - --timestamp=none "$DEST" >/dev/null 2>&1 || true
  touch "$DEST"
  LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  if [ -x "$LSREG" ]; then
    "$LSREG" -f "$DEST" >/dev/null 2>&1 || true
  fi
  echo "✓ 已安装并刷新注册表：$DEST"
fi
