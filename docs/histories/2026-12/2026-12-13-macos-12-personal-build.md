# macOS 12 个人构建分支

关联执行计划：[2026-12-13-macos-12-personal-build](../../exec-plans/active/2026-12-13-macos-12-personal-build.md)

在独立分支 `macos-12-support` 上支持 macOS 12 Monterey，不合并主线。

## 交付内容

- Electron 由 44.9.3 降至 43（锁文件解析为 43.9.2，Chromium 150，最后一个支持 Monterey 的版本）。
- 回退 Electron 44 引入的剪贴板 API：
  - `src/main/lib/clipboard.ts` 改用 `nativeImage` 写图，webp/avif 先用 sharp 转 PNG。
  - `src/main/action/clipboard-translation.ts` 改用同步 `clipboard.readImage()` / `readText()`。
  - 移除 `BrowserWindow` 的 `windowStatePersistence` 与 `name`（44 新增，43 类型不存在）。
  - 右键复制菜单去掉 Promise `.catch()`。
- `native/ocr/macos/src/capture.m` 增加 macOS 12 的 CoreGraphics 回退：
  - 显示器枚举 `CGGetOnlineDisplayList` + `CGDisplayBounds`。
  - 窗口枚举 `CGWindowListCopyWindowInfo`。
  - 整屏 `CGDisplayCreateImage`；区域截图按显示器 scale 裁剪；窗口截图 `CGWindowListCreateImage`。
  - 原 ScreenCaptureKit 实现改名为 `sc_*` 并加 `API_AVAILABLE(macos(13.0))`，入口用 `@available` 分派。
- `native/ocr/macos/build.mjs` 将 `ScreenCaptureKit` 改为 `-weak_framework`，避免 macOS 12 上 dyld 找不到 13+ 框架。
- 最低版本配置由 13.0 改为 12.0：`electron-builder.yml`、`scripts/build-native-dependencies.mjs`、`scripts/build-adblock.mjs`、`native/accessibility/macos/build.mjs`、`native/macos/build.mjs`、`native/ocr/macos/build.mjs`。
- 新增 `.github/workflows/build-macos12.yml`：`macos-15-intel` 上构建 x64，校验 macOS 15.2 SDK，上传 dmg/zip/latest-mac.yml。
- `native/accessibility/macos/src/ax_text_marker.h`：AXTextMarker 常量改为 `dlsym(RTLD_DEFAULT, ...)` 运行时查找。`extern` 强引用会让 macOS 12 加载 `.node` 时因 `kAXAttributedStringForTextMarkerRangeParameterizedAttribute` 不存在而被 dyld 拒绝。
- `native/ocr/macos/src/ocr.m`：`automaticallyDetectsLanguage`（实际为 macOS 13+）加 `@available` 守卫，12 上依赖显式语言列表。
- `native/system-translation/main.swift`：macOS 26 专属的 `TranslationSession(installedSource:)` / `TranslationError.notInstalled` 用 `#if compiler(>=6.2)` 隔离，旧 SDK 走 macOS 15 的 `translationTask` 路径。
- CI 增加 `--publish never` 关闭 electron-builder 自动发布，另用 `gh release` 发布到 fork 的 `macos12-v<version>` tag 并覆盖资产。
- macOS OCR 增加 `language` 配置与设置页「识别语言」下拉；`macOcrLanguages` 按语言返回列表，`auto` 时补全意/西/葡；原生层用 `supportedRecognitionLanguages` 过滤系统不支持的标识符（修复 macOS 12 中文被当拉丁乱码）。

## 关键决策

- 只做个人分支：降级 Electron 会影响 Windows 与 macOS 13+ 用户。
- 只构建 x64：目标机器为 Intel MacBook Air 2015。
- 编译放 CI：macOS 12 最高 Xcode 14.x 不包含 `SCScreenshotManager` / `captureImageInRect` 声明，本机无法编译现有 OCR 模块。
- 系统翻译 helper 保持 macOS 15 target：运行时门控已存在，12 上自动不可用。

## 验证

- 已通过：
  - `npm run typecheck`（node + web）、构建管线测试 22/22、OCR 相关测试。
  - GitHub Actions 构建全绿，dmg 发布到 Release。
  - macOS 12 真机：启动进入主界面，`Alt+D` 划词取词可用。
  - 截图翻译：德文识别与翻译正确。
- 待验证：
  - 中文 OCR（需更新到含语言过滤与语言选择的版本）。
  - 悬停查词、多显示器、窗口截图。
- 未验证项：
  - 第三方 prebuild（better-sqlite3、sharp、selection-hook）的 minos 仅由真机启动间接验证。
