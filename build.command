#!/bin/zsh -f
# 本机构建，仅依赖 macOS 的 Command Line Tools。中间产物写入独立目录。
set -euo pipefail
cd "${0:A:h}"
build="${CANVAS_BUILD_DIR:-$PWD/.build}"
app="${CANVAS_APP:-$PWD/dist/Codex Canvas.app}"
build="${build:A}"
app="${app:A}"
contents="$app/Contents"
mkdir -p "$build/Canvas.iconset" "$build/swift-cache" "$contents/MacOS" "$contents/Resources"

# 编译原生外壳、图标，并原样封装本地页面和内置图。
swiftc -swift-version 5 -O -target arm64-apple-macosx14.0 -module-cache-path "$build/swift-cache" mac/main.swift mac/Recovery.swift -o "$contents/MacOS/Canvas"
swiftc -module-cache-path "$build/swift-cache" -target arm64-apple-macosx14.0 mac/icon.swift -o "$build/draw-icon"
"$build/draw-icon" "$build/Canvas.iconset" mac/Bluebird.png
iconutil -c icns "$build/Canvas.iconset" -o "$contents/Resources/Bluebird.icns"
# 设置面板沿用同一套图标的 128 像素版本。
cp "$build/Canvas.iconset/icon_128x128.png" "$contents/Resources/Mark.png"
cp mac/Info.plist "$contents/Info.plist"
# 仅打包运行资源和署名文件，避免带入本机测试数据。
cp LICENSE NOTICE THIRD_PARTY_NOTICES.md Resources/{Default.png,index.html,model.js,panel.css,panel.js,wallpaper.css,appearance.mjs,bridge.mjs,session.mjs,styles.mjs} "$contents/Resources/"
# 模糊壁纸使用小尺寸显示副本。面板、原图预览和清晰模式保留完整 PNG。
sips -Z 2048 -s format jpeg -s formatOptions 95 Resources/Default.png --out "$contents/Resources/Display.jpg" >/dev/null
plutil -lint "$contents/Info.plist"

# 只为自己构建的 Canvas 添加本机签名，官方应用包保持原样。
codesign --force --sign - --identifier local.codexcanvas.wallpaper "$app"
codesign --verify --strict "$app"
echo "构建完成 $app"
