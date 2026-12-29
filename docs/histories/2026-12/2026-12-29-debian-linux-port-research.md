# Debian GNU/Linux 移植调研与计划

- 完成日期：2026-12-29

## 结果与改动

- 新增 `docs/debian-linux-port.md`，记录 Dictol 移植到 Debian GNU/Linux 的现状盘点、限制分析和分阶段实施计划。
- 关键发现：Linux 支持在 `9710587` 中被移除；`@dictol/accessibility-native` 在 Linux 导入即因缺失 prebuild 崩溃；`@dictol/ocr-native` 与 macOS 系统翻译/朗读无 Linux 实现；`selection-hook` Linux 预编译依赖 `GLIBC_2.38`、X11 可用但 Wayland 有限制且需 XWayland 定位；Electron 38+ 默认原生 Wayland，全局快捷键/托盘/桌面文件需按 Linux 规则适配；Debian 13 使用 `*t64` 包名并通过 `Provides` 兼容旧依赖名。
- 补充调研了 `/home/yx/git/Ciyue` 的 Android OCR 实现：Ciyue 使用 ONNX Runtime Android + PP-OCRv6 模型（`det.onnx`、`rec.onnx`、`keys.txt`，Apache-2.0）在 Kotlin 中完成检测/识别后处理与分词，目前仅 Android 启用。据此将 `docs/debian-linux-port.md` 的 Phase 3 主方案从 Tesseract 改为优先 PP-OCR ONNX + ONNX Runtime（`onnxruntime-node` 或 Rust `ort`），并明确 Linux 截图/选区链路仍需单独验证。
- 补充 KDE Wayland 截图集成调研（见 `docs/debian-linux-port.md` 3.6）：Spectacle 没有导出插件 API，但 Export 菜单通过 `KApplicationTrader::queryByMimeType("image/png")` 自动发现声明 `image/png` 的桌面应用；Spectacle CLI `-r -b -o` 与 DBus `RectangularRegion`/`ScreenshotTaken` 可供 Dictol 主动调用；通用方案为 `xdg-desktop-portal` Screenshot。建议采用可插拔截图后端（portal / Spectacle / X11 desktopCapturer / 文件导入），不修改 Spectacle 源码。
- 补充 Wayland 窗口定位与 KDE 快捷键调研（见 3.7）：KDE Wayland 下 Electron `globalShortcut` 默认走 GlobalShortcuts portal，KDE 静默绑定并由系统设置管理，需要匹配 `.desktop` 的 `desktopName`；窗口绝对定位无通用/私有 API，layer-shell/xdg_popup 需要原生 surface，KWin 脚本不稳定，现阶段建议 XWayland 定位 + portal/KGlobalAccel 处理快捷键。
- 补充调研 Ciyue PC 密钥存储并记录产品决策：Ciyue 的 `simple_secure_storage` 在 Linux 用 libsecret、Windows 用 Credential Manager、macOS 用 Keychain，但仅 Forvo TTS key 与云同步凭据走安全存储，AI provider 和翻译源 key 存在明文 `shared_preferences`；按用户决策，Dictol 在 Linux 下对 AI/翻译 key 采用明文 JSON（0600）存储，Windows/macOS 保持 Electron `safeStorage`，在线 TTS key 仍暂时走 `safeStorage`。Linux 目标优先 KDE/XFCE 和 `.deb`，GNOME 托盘不作为验收目标；系统朗读后续接其他 TTS 后端。

## 验证与剩余事项

- 调研阶段结论已汇总到 `docs/debian-linux-port.md`。后续 Phase 1 实施状态、构建验证与待办事项以该文档第 8 节为准（已完成 Linux 原生构建与 `.deb` 打包，待 KDE/XFCE 实机界面验收）。
