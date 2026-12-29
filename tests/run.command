#!/bin/zsh -f
# 所有构建和临时截图留在仓库内，避免复用其他版本的安装路径。
set -euo pipefail
cd "${0:A:h}/.."
unset CANVAS_BUILD_DIR CANVAS_UPDATE_APP CANVAS_ZIP CANVAS_OLD_VERSION
export CANVAS_APP="$PWD/dist/Codex Canvas.app" CANVAS_SHOTS="$PWD/.build/shots"
mkdir -p "$CANVAS_SHOTS"
./build.command

# 用隔离的应用副本测试升级与自动重连，绝不运行安装面板。
./build-update.command
./tests/handoff.command
CANVAS_OLD_VERSION=0.1.10 ./tests/handoff.command
swiftc -swift-version 5 -target arm64-apple-macosx14.0 -module-cache-path "$PWD/.build/swift-cache" \
  mac/Recovery.swift tests/RecoveryChecks.swift -o .build/check-recovery
.build/check-recovery

# 用模拟会话与临时浏览器配置检查壁纸效果，不调用真实客户端测试。
for suite in lifecycle panel preview glass reading titlebar style; do
  echo "▶ $suite"
  node "tests/$suite.test.mjs"
done
