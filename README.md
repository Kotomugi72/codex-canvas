# <img src="Resources/Mark.png" width="44" alt=""> Codex Canvas

给 macOS 上的 Codex 换一张本地壁纸。首页可以保留清晰的画面，对话页可以单独调淡背景，方便阅读长文和代码。主题、字体与强调色仍在 Codex 里设置。

Unofficial wallpaper and glass effects for Codex on Apple Silicon Macs. Built with Swift, AppKit and WebKit.

![Codex Canvas 设置面板，展示首页壁纸、侧栏和液态玻璃输入框](fig/preview.png)

[查看深色模式下的对话页](fig/preview-dark.png) · [本地输入框示例](tests/composer.html)

内置壁纸为《莉兹与青鸟》同人插画 **[-SOMEDAY YOU WILL-](https://x.com/555Emauma/status/1990408888785449330)**，由 [埋（@555Emauma）](https://x.com/555Emauma) 于 2025 年 11 月 17 日发布。桌面版去掉了上下黑边。

## 从源码启动

需要 Apple Silicon Mac、macOS 14 或更高版本，以及 Xcode Command Line Tools。使用壁纸还需要在 `/Applications` 或 `~/Applications` 里安装带有 Codex 窗口和内置 Node 的官方 `ChatGPT.app` 或 `Codex.app`。仅构建和查看预览无需安装 Codex。

```sh
# 下载源码并在仓库的 dist 目录构建应用
git clone https://github.com/Kotomugi72/codex-canvas.git
cd codex-canvas
./build.command

# 可选，先看示例窗口。预览模式会保存你调整的本地设置
open "dist/Codex Canvas.app" --args --preview
```

1. 如果打开了预览，用 ⌘Q 退出 Canvas。保存手头工作，再用 ⌘Q 退出已打开的 Codex。
2. 把 `dist/Codex Canvas.app` 拖入「应用程序」，双击它启动 Codex。在面板里打开「启用壁纸」。
3. 要换图，点击「更换图片」，选择不超过 25 MB 的 PNG、JPEG 或 WebP 文件。

如果 Codex 已经独立运行，Canvas 会保留当前窗口。启用壁纸后可以选择「退出后恢复」，等你自行退出 Codex 后再重开一次。等待期间可取消。

## 调整外观

在「铺满」模式下，可以在 100% 至 200% 之间缩放壁纸，直接在预览里拖动。点「放大预览」只会扩大查看区域。拖动时按 Esc 可撤销本次移动，再按 Esc 返回设置。点一下预览后，可用方向键微调，按住 Shift 加大步长。

| 想要的效果 | 操作 |
| --- | --- |
| 对话页和首页一样通透 | 打开「首页与对话共用设置」，在「对话」中将「正文衬底」调到 0% |
| 首页鲜明，正文易读 | 关闭共用设置，分别调整两页的壁纸浓度、模糊和取景 |
| 看全图片 | 选择「完整」，切回「铺满」时恢复上次的缩放比例 |
| 恢复居中 | 点击缩放百分比右侧的定位图标，当前取景回到 100% 并居中 |
| 降低背景干扰 | 提高正文衬底或两侧栏不透明度，输入框可选磨砂或液态玻璃 |
| 临时恢复原生外观 | 关闭「启用壁纸」，保留连接和参数 |
| 完全独立使用 Codex | 取消等待，退出 Codex 后从官方图标启动 |

关闭设置窗口或退出 Canvas 后，已连接的 Codex 会保持当前外观。重新打开 Canvas 可以继续调节。退出 Codex 时，本次壁纸会话随之结束。

设置面板跟随系统深浅色。启用「减少动态效果」会停用控件过渡，提高对比度或降低透明度会隐藏壁纸，仍可查看原图。液态玻璃在加载图片时取一次缩略图亮度，用于调整边缘反光。实际窗口使用 Codex 的主题，窗口比例和对话衬底的边缘过渡可能与示例不同。

## 连接和本地数据

- Canvas 先校验官方应用的签名，再用 `--remote-debugging-pipe` 启动客户端，通过私有调试管道应用 CSS。调试管道具有较高权限，请只运行信任的构建。运行时无需开放 TCP 调试端口，也不会改写官方应用包。
- 设置、自选图片副本和本地样式保存在 `~/Library/Application Support/Codex Canvas/`。预览使用内置示例对话。Canvas 不上传壁纸或聊天记录。
- macOS 可能将从 Canvas 启动的应用的文件访问请求归给 Canvas。可按需授权，或退出后从官方图标独立启动。构建使用本机临时签名，未经 Apple 公证。
- 这是独立项目，与 OpenAI 无隶属关系。官方桌面应用更新可能改变页面结构，影响样式。保持 Canvas 运行时，如果已连接的客户端原地升级并在 90 秒内重开，面板可等待你退出新版后自动重新连接一次。

## 开发与测试

只修改 [壁纸样式](Resources/wallpaper.css) 时，可以在仓库根目录执行 `node apply-style.mjs --apply` 热更新本机样式，执行 `node apply-style.mjs --reset` 恢复内置样式。更改 Swift 或 JavaScript 后需重新构建。

0.2.0 使用 `wallpaper-v2.css`，旧版 `wallpaper-v1.css` 保留在原位置。升级后旧版的自定义 CSS 不会自动加载。

测试另需 Node.js、npm、Python 3 和安装在「应用程序」中的 Google Chrome。

```sh
# 安装浏览器和截图测试依赖，仅开发测试时需要
npm install --no-save --package-lock=false playwright-core pngjs

# 构建应用与更新器，使用临时副本、模拟会话和示例页面进行回归测试
./tests/run.command
```

测试输出保存在 `.build/`。默认测试不会安装应用或启动真实的 Codex 会话。

可选的性能对照使用两条各 241 轮的本地示例对话，记录滚动、切换对话与输入框聚焦时的动画帧间隔和浏览器绘制事件。结果仅用于比较样式开销。

```sh
# 从 0.1.10 提取旧样式，在同一临时浏览器中交替运行两个版本
mkdir -p .build
git show 4c3025e:Resources/wallpaper.css > .build/0.1.10.css
node tests/performance.mjs .build/0.1.10.css
```

## 许可与致谢

面板交互与动效参考 Emil Kowalski 的 [Apple Design](https://aiforui.dev/skills/apple-design) 与 [设计技能库](https://github.com/emilkowalski/skills)。

代码采用 [GPL-3.0-only](LICENSE)。窗口匹配和壁纸分层参考 [Codex Prism for macOS](https://github.com/YZLSHAKE/codex-prism-mac/tree/v0.3.8)，上游项目包括 [Codex Prism](https://github.com/XiGuaOhh/codex-prism) 和 [RMvdesi 的 Obsidian Prism](https://github.com/RMvdesi/obsidian-prism)。详见 [NOTICE](NOTICE) 和 [第三方说明](THIRD_PARTY_NOTICES.md)。

[内置壁纸](Resources/Default.png)及预览中的插画版权归原作者埋所有。[青鸟图标](mac/Bluebird.png)由本项目使用图像生成工具另行制作，[面板图标](Resources/Mark.png)由 [Swift 脚本](mac/icon.swift) 生成。代码许可不涵盖这些美术素材。
