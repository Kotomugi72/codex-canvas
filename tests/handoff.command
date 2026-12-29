#!/bin/zsh -f
# 仅验证本次构建的更新面板和应用副本，隔离测试程序不接触真实客户端。
set -euo pipefail
cd "${0:A:h}/.."
build="${CANVAS_BUILD_DIR:-$PWD/.build}"
work="$build/qa"
mkdir -p "$work"
ditto "${CANVAS_UPDATE_APP:-$PWD/dist/更新 Codex Canvas.app}" "$work/Verify.app"
swiftc -D HANDOFF -D VERIFY_HANDOFF -swift-version 5 -target arm64-apple-macosx14.0 -module-cache-path "$build/swift-cache" mac/main.swift mac/Update.swift tests/UpdateChecks.swift -o "$work/Verify.app/Contents/MacOS/CanvasUpdate"
codesign --force --sign - "$work/Verify.app"
# 只给测试目标写入原版本标识，验证中途变忙时不会替换，再检查完整签名。
fixture=$(mktemp -d "$work/Old-XXXXXX")
mkdir -p "$fixture/Codex Canvas.app/Contents"
cp mac/Info.plist "$fixture/Codex Canvas.app/Contents/"
plutil -replace CFBundleShortVersionString -string "${CANVAS_OLD_VERSION:-0.1.5}" "$fixture/Codex Canvas.app/Contents/Info.plist"
# 两个本地套接字均由本次测试创建，一个在监听，一个只留下路径。
python3 - "$work/Verify.app/Contents/MacOS/CanvasUpdate" "$fixture/Codex Canvas.app" <<'PYTEST'
import pathlib, socket, subprocess, sys, tempfile
with tempfile.TemporaryDirectory(dir="/private/tmp") as tmp:
    with socket.socket(socket.AF_UNIX) as stale:
        stale.bind(tmp+"/stale")
    with socket.socket(socket.AF_UNIX) as live:
        live.bind(tmp+"/live")
        live.listen(1)
        subprocess.run([sys.argv[1],sys.argv[2],tmp], check=True)
        assert pathlib.Path(tmp+"/stale").is_socket()
PYTEST
codesign --verify --strict --verbose=2 "$fixture/Codex Canvas.app"
