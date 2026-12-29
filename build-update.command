#!/bin/zsh -f
# 先执行 build.command 生成正式应用，再将同一份 ZIP 内置在过渡面板中。
set -euo pipefail
cd "${0:A:h}"
build="${CANVAS_BUILD_DIR:-$PWD/.build}"
app="${CANVAS_APP:-$PWD/dist/Codex Canvas.app}"
output="${CANVAS_UPDATE_APP:-$PWD/dist/更新 Codex Canvas.app}"
zip="${CANVAS_ZIP:-$PWD/dist/Codex-Canvas-macOS-arm64.zip}"
dst="$output/Contents"
mkdir -p "$dst/Resources" "$dst/MacOS" "$build/swift-cache"
codesign --verify --strict "$app"
ditto -c -k --keepParent "$app" "$zip"
cp "$zip" "$dst/Resources/Codex-Canvas-macOS-arm64.zip"
cp "$app/Contents/Resources/"{Bluebird.icns,Mark.png,Default.png,bridge.mjs,index.html,model.js,panel.css,panel.js,wallpaper.css,LICENSE,NOTICE,THIRD_PARTY_NOTICES.md} "$dst/Resources/"
# 更新面板和正式版共用同一份壁纸预览与设置模型。
cp mac/Info.plist "$dst/Info.plist"
plutil -replace CFBundleVersion -string 17 "$dst/Info.plist"
plutil -replace CFBundleIdentifier -string local.codexcanvas.update0110 "$dst/Info.plist"
plutil -replace CFBundleName -string '更新 Codex Canvas' "$dst/Info.plist"
plutil -replace CFBundleDisplayName -string '更新 Codex Canvas' "$dst/Info.plist"
plutil -replace CFBundleExecutable -string CanvasUpdate "$dst/Info.plist"
swiftc -D HANDOFF -swift-version 5 -O -target arm64-apple-macosx14.0 -module-cache-path "$build/swift-cache" mac/main.swift mac/Update.swift -o "$dst/MacOS/CanvasUpdate"
codesign --force --sign - "$output"
codesign --verify --strict --verbose=2 "$output"
