#!/bin/bash
# AI Price Hub 统一构建脚本
# 用法：
#   ./build.sh              构建前端 + macOS .app
#   ./build.sh --install    构建并同步安装到 ~/Applications/AI 卡网聚合搜索.app
#   ./build.sh --dmg        额外生成 dist/AI-Price-Hub-macOS.dmg
#   ./build.sh --all        同时构建 macOS (.app + .dmg) 与 Windows (x64 .exe)
set -euo pipefail
cd "$(dirname "$0")"

APP="AI 卡网聚合搜索.app"
BIN="Hub"
INSTALL=0
MAKE_DMG=0
BUILD_WIN=0

for arg in "$@"; do
  case "$arg" in
    --install) INSTALL=1 ;;
    --dmg)     MAKE_DMG=1 ;;
    --win)     BUILD_WIN=1 ;;
    --all)     MAKE_DMG=1; BUILD_WIN=1 ;;
  esac
done

if [ -d "ui/node_modules" ]; then
  echo "→ 构建前端界面（Vite 单文件离线包）"
  (cd ui && npm run build)
fi

echo "→ 清理旧包"
rm -rf "$APP"
mkdir -p build dist

echo "→ 编译 macOS Objective-C"
clang -fobjc-arc -O2 -Wall -Wextra \
  -mmacosx-version-min=12.0 \
  -framework Cocoa -framework WebKit \
  sources/main.m -o "build/$BIN"

echo "→ 组装 .app"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "build/$BIN" "$APP/Contents/MacOS/$BIN"
cp Info.plist "$APP/Contents/Info.plist"
cp resources/index.html "$APP/Contents/Resources/index.html"
chmod 644 "$APP/Contents/Info.plist" "$APP/Contents/Resources/index.html"
if [ -f resources/AppIcon.icns ]; then
  cp resources/AppIcon.icns "$APP/Contents/Resources/AppIcon.icns"
  chmod 644 "$APP/Contents/Resources/AppIcon.icns"
fi

echo "→ 临时签名"
codesign --force --sign - --timestamp=none "$APP" >/dev/null 2>&1 \
  && echo "   已签名（ad-hoc）" || echo "   签名跳过，本地运行不受影响"

touch "$APP"
echo "✓ macOS .app 完成：$(pwd)/$APP"

if [ "$MAKE_DMG" -eq 1 ]; then
  echo "→ 打包 macOS DMG"
  STAGE="$(mktemp -d)"
  ditto "$APP" "$STAGE/$APP"
  ln -s /Applications "$STAGE/Applications"
  DMG="dist/AI-Price-Hub-macOS.dmg"
  rm -f "$DMG"
  hdiutil create -volname "AI Price Hub" -srcfolder "$STAGE" -ov -format UDZO "$DMG" >/dev/null
  rm -rf "$STAGE"
  ls -lh "$DMG"
  echo "✓ macOS DMG 完成：$DMG"
fi

if [ "$BUILD_WIN" -eq 1 ]; then
  echo "→ 构建 Windows x64 原生程序"
  (cd desktop/windows && ./build-windows.sh)
fi

if [ "$INSTALL" -eq 1 ]; then
  DEST="$HOME/Applications/$APP"
  echo "→ 安装到 $DEST"
  pkill -f "$DEST/Contents/MacOS/$BIN" >/dev/null 2>&1 || true
  mkdir -p "$HOME/Applications"
  rm -rf "$DEST"
  ditto "$APP" "$DEST"
  touch "$DEST"
  LSREG="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
  if [ -x "$LSREG" ]; then
    "$LSREG" -f "$DEST" >/dev/null 2>&1 || true
  fi
  echo "✓ 已安装并刷新注册表：$DEST"
fi
