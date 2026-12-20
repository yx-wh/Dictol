# macOS 12 个人构建分支

- 状态：active
- 创建日期：2026-12-13
- 关联 Issue/PR（可选）：无（个人分支，不合并主线）

## 目标与范围

- 需求：在 MacBook Air 2015（最高 macOS 12 Monterey）上运行 Dictol，保留截图翻译/OCR 等完整功能。主线继续使用 Electron 44 与 macOS 13 最低版本，本分支单独维护 macOS 12 构建。
- 涉及范围：
  - 分支 `macos-12-support`，不合并 `main`。
  - Electron 44 → 43.7.11（Chromium 150，最后一个支持 Monterey 的版本）。
  - `native/ocr/macos` 增加 macOS 12 的 CoreGraphics 截图回退，保留 13/14/15.2 的 ScreenCaptureKit 快路径。
  - 原生构建与打包最低版本由 13.0 调整为 12.0。
  - 新增 GitHub Actions x64 构建（macOS 12 本机无法安装新 Xcode，编译必须在 CI 完成）。
- 验收标准：
  - CI 产出可在 macOS 12 上启动的 x64 `.dmg` / `.app`。
  - macOS 12 上本地词典查询、聚合视图、AI 查词、悬停查词、划词工具栏、生词本、摘抄笔记可用。
  - macOS 12 上截图翻译、区域截图 OCR、窗口截图可用（CoreGraphics 回退）。
  - macOS 13+ 的原有 ScreenCaptureKit 行为不被破坏。

## 步骤与进度

- [x] 创建 `macos-12-support` 分支并建立本计划。
- [x] 降级 Electron 到 43（锁定 43.9.2），回退 44 引入的 clipboard API（`ClipboardItem` / `clipboard.read()`）与 `windowStatePersistence` / `name` 选项。
- [x] `capture.m` 增加 CoreGraphics 回退（显示器/窗口枚举、整屏/区域/窗口截图），ScreenCaptureKit 路径按 `@available` 分派。
- [x] `native/ocr/macos/build.mjs` 改为弱链接 ScreenCaptureKit，避免 macOS 12 上 dyld 加载失败。
- [x] 构建脚本、打包配置、测试断言统一调整为 12.0。
- [x] 新增 `.github/workflows/build-macos12.yml`（`macos-15-intel` runner，x64，产物 artifact）。
- [x] 更新 `native/ocr/README.md`、`native/macos/README.md`、`native/ocr/index.d.ts` 的版本描述。
- [x] 本地类型检查与构建管线测试通过。
- [x] CI 构建通过，产物在 macOS 12 真机启动并验证 `Alt+D` 划词取词。
- [x] macOS OCR 增加语言选择（`MacOcrConfig.language`），原生层按系统支持的语言过滤。
- [x] 合并主线 `ba74feb`：`ax_text_marker.h` 改用 `#ifndef` + `CFSTR` 补齐宏定义，替换先前的 dlsym 方案。
- [x] macOS 12 上 OCR 语言下拉隐藏系统不支持的日语、韩语（preload 暴露 `systemVersion`，`macOcrLanguageOptionsForVersion` 过滤）。
- [x] macOS 12/13 反向选区：`AXTextMarkerRangeCreate` 读不到文本时交换 anchor/focus 重试（`accessibility.m`、`editable_replacement.m`）。
- [x] 合并主线 PR #8（Hunspell 词形还原）：`binding.gyp` 的 `MACOSX_DEPLOYMENT_TARGET` 改由环境变量覆盖（默认 13.0，CI 传 12.0），CI 构建新增 `hunspell.node`。
- [x] Hunspell 增加中文繁简/异体逐字组合（`getCharVariantForms`），支持 `hunspell_zh_CN` 词表；实测 `闲适`/`电脑`/`复制`/`繁體`/`頭髮` 等。

## 关键决策

- Electron 43 是最后一个支持 macOS 12 的版本：Chrome/Chromium 150 为最后支持 Monterey 的版本，Chrome 151 起要求 macOS 13。
- 不做主线合并：降级 Electron 会影响 Windows 与 macOS 13+ 用户，因此只在个人分支承载。
- 只构建 x64：目标机器为 Intel MacBook Air 2015，减少 CI 时间。
- 编译在 CI：macOS 12 最高可装 Xcode 14.x（SDK 13.x），不包含 `SCScreenshotManager`（14.0）与 `captureImageInRect`（15.2）声明，本机无法编译现有 OCR 模块。
- 系统翻译 Swift helper 维持 macOS 15 target 不变：`src/main/translation/system.ts` 已有运行时门控，macOS 12 上自动不可用，不影响启动。
- （已更正）触摸板左右滑动切换词典：`5f6a704` 不在 `main` 历史里，代码中也没有 `dictionary-swipe` 文件，不存在由 Electron 降级导致的这项功能损失。

## 验证

- 已通过：
  - `npm run typecheck`（node + web）。
  - 构建管线测试 22/22、OCR 设置/语言列表/截图 OCR/剪贴板翻译相关测试、新增 OCR 语言过滤测试通过。
  - GitHub Actions 构建全绿，产出 x64 dmg 并发布到 Release `macos12-v0.4.5`。
  - macOS 12 真机：应用启动进入主界面，`Alt+D` 划词取词可用；划词工具栏、双击复制、翻译并替换三个功能可用（AXTextMarker 改用 `#ifndef` + `CFSTR` 后选区上下文读取恢复正常）。
  - 截图翻译：德文识别与翻译正确（CoreGraphics 回退与 Retina 缩放正常）。
- 待验证：
  - 中文 OCR（需更新到含语言过滤与语言选择的版本）。
  - 悬停查词、多显示器、窗口截图。
  - 反向选区（从后往前选）在 macOS 12 上的划词上下文读取。
- 未验证项：
  - `CGWindowListCreateImage` 与 ScreenCaptureKit 的坐标/遮挡语义差异。
  - 第三方 prebuild（better-sqlite3、sharp、selection-hook）的 minos 仅由真机启动间接验证，未逐一检查。
