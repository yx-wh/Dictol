# Dictol 移植到 Debian GNU/Linux：调研与实施计划

> 调研日期：2026-12-29。本文记录 Linux 移植的调研结论与实施计划，按用户习惯直接维护在 `docs/` 下，不沿用原作者的强制 `exec-plans`/`histories` 流程。
> 背景：原上游仓库 `toddalia/dictol` 已于 2026-12-26 归档停更（GitHub API `archived: true`），本仓库作为 fork 继续开发，不再向原上游提交或回馈 PR。Phase 1a~1c 已实施并生成本机 `.deb`（详见第 8 节），Phase 1d 的用户实机界面验收与 CI 更新仍待完成。
> 调研主机：Debian GNU/Linux 13 (trixie) amd64，glibc 2.41，GCC 14.2，Rust 1.98，Python 3.13；仓库 `.nvmrc` 为 Node v26.7.0，`package-lock.json` 锁定 Electron 44.9.3。

## 1. 结论摘要

- **核心功能可移植**：词典解析（Rust `native/mdict`）、SQLite 存储（`better-sqlite3` + `sqlite-simple` 扩展）、Hunspell 词形还原、翻译服务、AI、Web 服务、生词本、摘抄、在线词典等都是跨平台代码，Linux 上的主要障碍在**构建与打包配置、原生模块加载、桌面集成和部分 Linux 专属原生能力**。
- **仓库当前已显式移除 Linux 支持**：提交 `9710587`（`build: 移除 Linux 平台支持`）删除了 Linux 打包配置、`build-linux.mjs`、Linux SQLite 扩展预编译库以及 `selection-hook` 的 Linux 环境判断逻辑；部分旧实现可以恢复，但不能原样照搬（例如旧的 `@dictol/accessibility-native` 加载器在 Linux 上同样会在启动时崩溃）。
- **首要目标建议**：Debian 13 (trixie) amd64；**KDE（Wayland 走 XWayland）与 XFCE（X11）优先**，GNOME 托盘/桌面集成不作为验收目标。X11 会话完整支持；Wayland 先以 XWayland（`--ozone-platform=x11`）兼容运行，并明确标注限制。Debian 12 (bookworm) 的兼容性受 `selection-hook` 预编译库需要 `GLIBC_2.38`（bookworm 为 glibc 2.36）限制，需要额外从源码重编 `selection-hook` 或另行验证。
- **Linux 上最棘手的是三块**：
  1. `@dictol/accessibility-native` 与 `@dictol/ocr-native` 没有 Linux 实现，前者还会在导入时直接 `require` 缺失的 prebuild 导致主进程启动失败；
  2. Wayland 对跨应用划词、全局快捷键和弹窗绝对定位都有系统级限制；
  3. macOS 专属的“系统翻译 / 系统朗读”基于 Swift helper，Linux 没有等价实现；系统翻译在 Linux 上保持禁用（由在线翻译覆盖），系统朗读先禁用/降级，后续按需求接入其他 TTS 后端。OCR 识别本身可以走 PP-OCR ONNX 模型（参考 Ciyue 的 Android 实现，见 3.5），不需要依赖系统 Tesseract。

## 2. 现状盘点

### 2.1 平台支持与构建链条

仓库当前在多个入口硬编码了 `darwin` / `win32`：

| 位置 | 当前行为 | Linux 影响 |
| --- | --- | --- |
| `package.json` `os` | `["darwin", "win32"]` | 阻止把 Linux 作为正式支持平台；缺 `build:linux` / `build:native:linux:x64` 脚本 |
| `scripts/build-target.mjs` | 仅 `win-x64`、`mac-x64`、`mac-arm64`，宿主只允许 macOS/Windows | 无法解析 Linux 目标与宿主 |
| `scripts/build-native-dependencies.mjs` | 固定调用 `native:build`、`adblock:build`，macOS 额外构建 system-translation | 需要支持 Linux，且 Linux 需跳过 system-translation |
| `scripts/build-native.mjs` | 仅支持 macOS/Windows 靶三元组 | 需要加入 Linux 目标 |
| `scripts/build-application.mjs` | 给 electron-builder 传 `--mac` / `--win`，仅 macOS 暂存系统翻译 | 需要 `--linux` 分支，且不执行 system-translation 暂存 |
| `scripts/build-linux.mjs` | 已被删除（旧版只跑 electron-vite + electron-builder，不编原生依赖） | 需要恢复并改为与 Win/Mac 一致的完整流程 |
| `scripts/stage-sharp-native.mjs` | 只允许 `darwin-*`、`win32-x64` | 需要允许 `linux-x64` / `linux-arm64` |
| `scripts/strip-macos-signatures.mjs`（`afterPack`） | 只处理 macOS/Windows，其他平台直接抛错；旧版有 Linux 的 `pruneSqliteSimple` 分支 | 需要 Linux 校验/裁剪分支：校验 ELF 架构、裁剪 `sqlite-simple` 为非目标平台、验证必需原生模块 |
| `electron-builder.yml` | 已删除 `linux` 段；顶层 `files` / `asarUnpack` 多处排除 Linux 预编译产物 | 需要恢复 `linux` 段并重写平台过滤列表 |
| `.github/workflows/release.yml` | 矩阵仅 mac arm64/x64、win x64；发布资产校验写死三种文件 | 后续需要增加 Linux job 与 `.deb` 资产校验/校验和 |

旧 `electron-builder.yml` 的 `linux` 段可作为参考，但不要照搬：旧配置里还有已过时的 `drizzle/**` 过滤和 `snap` 目标；`maintainer: electronjs.org` 也是占位值。

### 2.2 原生模块与 NPM 依赖

| 模块 | Linux 现状 | 处理方向 |
| --- | --- | --- |
| `@dictol/mdict-native` | Rust + NAPI-RS；`native/mdict/package.json` 的 `napi.targets`、`build.mjs`、`wrapper.js` 只配置 darwin/win32。`wrapper.js` 在 Linux 上会直接抛 `Unsupported mdict native target`。Rust 源码基本跨平台，仅 `index.rs` 有 `cfg(windows)` 原子替换实现 | 增加 `x86_64-unknown-linux-gnu` / `aarch64-unknown-linux-gnu` 目标，预编译产物按 NAPI-RS 约定命名（`linux-x64-gnu.node` / `linux-arm64-gnu.node`），`wrapper.js` 增加 `linux` 映射并保留 `hashFile` 等导出 |
| `@dictol/hunspell-native` | node-gyp C++ 绑定，无平台限定；`prebuilds/` 被 `.gitignore` 忽略，由构建生成；`build.mjs` 用宿主 `process.platform`/`arch` 拼 `platform-arch` | Linux 上用 `g++`、`make`、Python 3、Node headers 编译即可；需验证 Hunspell 1.7.6 在 GCC 14 下能否通过，并确认交叉架构时 `platform-arch` 取自目标而非宿主 |
| `@dictol/accessibility-native` | `native/accessibility/index.js` 在模块加载时无条件 `require('./prebuilds/<platform>-<arch>/accessibility.node')`，Linux 无该文件，会抛 `MODULE_NOT_FOUND`。该包被 `selection-context.ts`、`editable-replacement.ts`、`double-copy-lookup.ts` 顶层/启动路径引入，**Linux 上主进程启动即崩溃** | 先改加载器：平台不支持或 prebuild 缺失时导出返回 `unsupported-platform` / `false` / `null` 的兼容实现；能力探测统一暴露给上层。Linux 原生实现（AT-SPI2）列为后续阶段 |
| `@dictol/ocr-native` | `index.js` 对非 darwin/win32 返回 `{}`；TS 通过具名导入调用，Linux 上触发 OCR 时会得到 `undefined` 调用错误 | Phase 1 做能力降级：禁用悬停 OCR、截图翻译、静默 OCR、剪贴板图片 OCR 与对应快捷键/入口；Phase 3 优先用 PP-OCR ONNX + ONNX Runtime 实现 Linux 识别（参考 Ciyue，见 3.5），另需解决 Linux 截图链路 |
| `@dictol/macos-native` | `index.js` 延迟加载原生二进制，`isLiquidGlassSupported` 已判断 `darwin`；WindowManager 顶层导入不会触发原生 require | 可在 Linux 上保留包壳，只需打包时排除其 prebuilds；确认 Linux 不会走到 `configureElectronPanel` / `NativeSelectionPanel` 等分支 |
| `selection-hook@2.1.2` | 自带 `prebuilds/linux-x64/linux-arm64`；Linux 实现基于 X11（XRecord + XFixes PRIMARY）与 Wayland（libevdev + data-control）。`ldd` 显示依赖：`libevdev.so.2`、`libX11.so.6`、`libXtst.so.6`、`libXfixes.so.3`、`libwayland-client.so.0`、`libstdc++.so.6`。预编译 x64 产物最高需要 `GLIBC_2.38` | Debian 13（glibc 2.41）可直接加载；Debian 12（glibc 2.36）不能直接加载上游 prebuild。打包需保留 `prebuilds/linux-*`，`.deb` 需补齐运行时依赖。Wayland 细则见第 3 节 |
| `adblock-rs` | Rust 源码构建（`scripts/build-adblock.mjs`）；脚本已识别 ELF 校验，但 `getBuildTarget` 无 Linux 目标 | 加入 Linux 目标与 Rust 构建；注意构建机 glibc 基线 |
| `better-sqlite3@13.0.2` | 包内自带 `prebuilds/linux-x64.node` / `linux-arm64.node`，需要 `GLIBC_2.34`（Debian 12/13 均满足）；当前 `electron-builder.yml` 的 win/mac 过滤排除 linux 产物 | Linux 打包保留目标架构 `prebuilds/linux-*.node`，`asarUnpack` 已包含 `better-sqlite3`，按 Linux 过滤规则调整 |
| `sharp@0.35.5` | `node_modules/@img` 已含 `sharp-linux-x64`、`sharp-libvips-linux-x64`；但 `stage-sharp-native.mjs` 与 `electron-builder.yml` 都拒绝/排除 Linux | 扩展 `stage-sharp-native.mjs` 目标列表；Linux 打包保留 `@img/sharp-linux-*` 与 `sharp-libvips-linux-*` 并纳入 afterPack 校验 |
| `native/sqlite-simple` | `getSqliteSimpleExtensionPath()` 在 Linux 上查找 `resources/sqlite-simple/linux-<arch>/libsimple.so`，但 Linux 预编译库在 `9710587` 被删除；启动时 `initDrizzleDB` 会 `loadExtension`，缺失则应用启动失败 | 恢复上游 `simple` v0.7.1 的 Linux 库（旧 `README` 仍保留归档 SHA-256：`libsimple-linux-ubuntu-latest.zip` 对应 linux-x64，`libsimple-linux-ubuntu-24.04-arm.zip` 对应 linux-arm64）；重新校验并记录 SHA-256；打包 `afterPack` 裁剪非目标平台目录 |
| `@dictol/system-translation` | Swift helper，仅 macOS 预编译；同时承担“系统翻译”和系统朗读（`--voices` / `--speak`） | Linux 上无 helper，`isSystemTranslationAvailable()` 恒为 false；需要禁用相关 UI，后续可选 Linux 后端 |

### 2.3 主进程中的平台分支

当前 `src/main` 里已有数十处 `process.platform` 判断，集中在：

- **取词服务** `src/main/selection-hook-service.ts`：`getCapabilities()` 只允许 `darwin`/`win32`，Linux 返回“不受支持”。被删前的实现曾调用 `hook.linuxGetEnvInfo()` 区分 X11/Wayland、GNOME Wayland（不可用）、Wayland 缺少输入设备权限、模块加载失败等，应基于该思路恢复并适配当前 `selection-hook` 的 API。
- **取词控制器** `src/main/controller/word-capture.ts`：`isTrusted` / `requestAccess` 只对 macOS 有意义；Linux 会走“supported=false”的 UI 分支（若恢复能力判断，需要补充 Linux 提示）。默认 OCR 快捷键 `Alt+S` / `Alt+T` 在 Linux 上仍会注册却无法工作，必须随 OCR 能力开关处理。
- **窗口管理** `src/main/window-manager.ts`：
  - 主窗口在非 macOS/Windows 上不传 `titleBarStyle`，即使用系统原生边框；但 renderer 始终渲染 `WindowTitleBar`（含 `-webkit-app-region: drag` 和导航按钮），需要确认是否出现“原生标题栏 + 应用标题栏”双栏，以及是否缺少窗口控制按钮；
  - `process.platform === 'linux' ? { icon } : {}` 在 `9710587` 被移除，Linux 需要恢复窗口图标（`resources/icon.png`）；同时配置 linux 桌面文件名/`WM_CLASS`，否则任务栏和 GNOME/KDE 的图标分组可能异常；
  - 划词工具栏、解释窗、翻译窗大量使用 `frame:false`、`transparent:true`、`skipTaskbar`、`focusable`、`setAlwaysOnTop('screen-saver')` 等特性，Linux/X11 可用但需实测；`skipTaskbar` 在 Electron 类型声明中仅标注 macOS/Windows，Linux 可能需结合窗口 `type`（`toolbar` / `utility` 等）验证。
- **深链接** `src/main/deep-link.ts`：仅在 darwin/win32 调用 `app.setAsDefaultProtocolClient`；Linux 需要 `.desktop` 文件的 `MimeType=x-scheme-handler/dictol`、`Exec=... %U`，并处理首次启动 argv 与二次启动 `second-instance`（现有 `findDeepLink(argv)` 逻辑已覆盖，但需实测 `xdg-open dictol://...`）。
- **托盘** `src/main/tray-manager.ts`：当前只通过 `click` / `right-click` 事件调用 `tray.popUpContextMenu()`。Electron 在 Linux 上使用 StatusNotifierItem/DBus，不应依赖 `libappindicator`，但许多桌面环境（尤其 GNOME 无 AppIndicator 扩展时）不会显示托盘，且 Linux 上菜单通常需要用 `tray.setContextMenu(menu)` 设置而不是点击后弹出。需要按平台调整托盘实现，并在托盘不可用时给出窗口关闭策略（否则关闭主窗口后应用常驻后台却没有入口）。
- **系统能力**：
  - `src/main/translation/system.ts` 的 `isSystemTranslationAvailable()` 仅 darwin；
  - `src/main/controller/tts.ts` 的 `tts:voices`、`tts:native-speak` 复用 system-translation helper；非 macOS 时 `preload/tts.ts` 回退到 `window.speechSynthesis`，Debian 精简安装可能没有 speech-dispatcher/espeak-ng，音色为空；
  - `src/main/accessibility/editable-replacement.ts` 的 `isEditableReplacementSupported()` 仅 darwin/win32；
  - `src/main/action/double-copy-lookup.ts` 依赖 `@dictol/accessibility-native` 的双按复制监听，Linux Phase 1 不具备。
- **凭证存储**：Windows/macOS 下 `ai-credentials.ts`、`lib/tts-credentials.ts`、`translation/credentials.ts` 继续使用 Electron `safeStorage`。Linux 下按决策：AI 查词与翻译服务密钥改为明文 JSON（文件权限 0600）保存在 userData，不依赖密钥环；在线 TTS 密钥（`lib/tts-credentials.ts`）暂时仍走 `safeStorage`，无密钥环时会报“当前系统无法安全保存…”，后续接其他 TTS 时再处理。
- **OCR/设置默认值**：`src/main/app-config.ts` 中非 macOS 的 `ocr` 默认使用 Windows 配置（`{engine:'system', language:'system', captureEngine:'gdi'}`），`parseConfig` 也是 `darwin ? Mac : win32 ? Windows : Windows`；`OcrController.saveConfig` 同样把非 macOS 都按 Windows 配置校验。Linux 需要独立的配置/能力判断，避免设置页显示 GDI/WGC 等无效选项。
- **Renderer**：
  - `SettingsPage.tsx` 只按平台隐藏“macOS 权限”；
  - `OcrSettingsPage.tsx` 以 `!isMac` 当 Windows，Linux 会显示错误文案和截屏方案；
  - `SystemVoiceSettings.tsx` 以 `mac ? ... : Windows...` 展示帮助文字；
  - `WordCaptureSettingsPage.tsx` 在 `9710587` 删除了 Linux Wayland 程序排除限制提示，应恢复；
  - `AppLayout.tsx` 的取词权限提示、`keyboard-shortcut.ts` 的快捷键格式化本身对 Linux 基本可用；
  - 需要将“是否支持某功能”的硬编码平台判断收敛为能力标志，而不是继续在页面里堆叠 `platform === 'linux'` 分支。

### 2.4 历史提交中可直接复用/不可直接复用的内容

参考 `git show 9710587^:<file>`：

- 可复用：
  - `electron-builder.yml` 旧 `linux` 段的 `icon`、`desktop.entry.MimeType`、`deb`/`AppImage` 目标思路；
  - `scripts/strip-macos-signatures.mjs` 中 Linux `pruneSqliteSimple(resources, 'linux', arch)` 分支；
  - `src/main/selection-hook-service.ts` 中基于 `linuxGetEnvInfo()` 的 Linux 环境/限制判断（需要按当前 `selection-hook` 类型重新核对字段）；
  - `native/sqlite-simple/prebuilds/linux-*` 可从历史恢复，更推荐从上游 v0.7.1 重新下载并按旧 README 中的 SHA-256 校验；
  - `WordCaptureSettingsPage.tsx` 的 Wayland 程序排除提示。
- 不可直接复用：
  - 旧 `@dictol/accessibility-native/index.js` 无条件 `require` prebuild，旧版能“存在 Linux 支持”可能只是当时尚未引入这些调用路径；现在必须补兜底；
  - 旧 `scripts/build-linux.mjs` 没有编译原生依赖，不符合当前 Win/Mac 的完整构建流程；
  - 旧 `electron-builder.yml` 的 `drizzle/**`、`snap` 目标、`maintainer: electronjs.org` 已过时。

## 3. Linux / Debian / Wayland 关键调研结论

### 3.1 Debian 13 包名与运行时依赖

- Debian 13 (trixie) 完成了 64-bit time_t 过渡，多个库改名为 `*t64`；本机 `apt-cache show` 确认：
  - `libgtk-3-0t64` 提供 `libgtk-3-0` 虚拟依赖；
  - `libasound2t64` 提供 `libasound2`；
  - `libatk-bridge2.0-0t64` 提供 `libatk-bridge2.0-0`；
  - `libcups2t64` 提供 `libcups2`。
  - 因此 electron-builder 26 的默认 Debian 依赖（`libgtk-3-0`、`libnotify4`、`libnss3`、`libxss1`、`libxtst6`、`xdg-utils`、`libatspi2.0-0`、`libuuid1`、`libsecret-1-0`）理论上可以由 Debian 13 的 `Provides` 满足，**但仍需用干净的 Debian 13 环境执行 `apt-get install ./dictol_*.deb` 实测**，不能只凭 Provides 推断。
- electron-builder 默认依赖没有覆盖 `selection-hook` 需要的库，Linux `deb.depends` 至少应补充/确认：
  - `libevdev2`、`libwayland-client0`、`libxfixes3`（`libx11-6`、`libxtst6` 通常由默认依赖/GTK 传递，但建议显式确认）；
  - 视实测补充 `libasound2`（音频）、`libgbm1`（GPU），并检查生成包内的 Electron 主程序 `ldd`。
- AppImage 依赖 FUSE：Debian 13 的包名是 `libfuse2t64`（未安装时必须安装或使用 `--appimage-extract-and-run`），因此 **`.deb` 应作为 Debian 首选分发格式**，AppImage 作为可选便携格式。
- Electron 的 Chromium 沙箱在 Debian 上依赖 userns/`chrome-sandbox`：用 electron-builder 生成的 deb 安装脚本处理权限，在干净环境安装后验证直接启动、不需要 `--no-sandbox`。Ubuntu 24.04+ AppArmor 限制可作为附录记录，不是 Debian 的主要问题。
- 中文字体：Debian 最小安装可能没有 CJK 字体，界面/词典渲染可能缺字；文档中建议安装 `fonts-noto-cjk`（或作为 `Recommend`，先不做硬依赖）。
- `package.json` 的 `desktopName` 与 electron-builder `linux.syncDesktopName: true` 需要配置为同一反向域名 ID（当前采用 `com.dictol.app`，生成的桌面文件为 `com.dictol.app.desktop`，`StartupWMClass` / Electron `app_id` 为 `com.dictol.app`）；Electron 文档明确 GNOME 50 / 新版 xdg-desktop-portal 会按 `app_id` 校验 portal 权限，不匹配可能导致 `globalShortcut` 绑定被拒且不报错。这是 Linux 桌面集成的关键项，不能省略。

### 3.2 Wayland 与 X11/XWayland

- Electron 38 起默认 `--ozone-platform=auto`，Wayland 会话中默认以原生 Wayland 运行；`ELECTRON_OZONE_PLATFORM_HINT` 已在 Electron 38 弃用、39 移除。**`app.commandLine.appendSwitch('ozone-platform', 'x11')` 在 JS 入口设置无效**，必须在启动前由命令行/`.desktop`/包装脚本传入。
- `selection-hook` 的 Linux 文档明确建议 Electron 在 Wayland 下以 XWayland 运行（`--ozone-platform=x11`），因为原生 Wayland 下 `BrowserWindow.setBounds()` / `setPosition()` / `getBounds()` 不可用或返回 0，而 Dictol 的工具栏、解释窗、翻译窗、OCR 高亮全都依赖绝对定位。
- 建议第一版通过 electron-builder `linux.executableArgs: ["--ozone-platform=x11"]`（并验证 deb 的 `.desktop` Exec 与 AppImage 启动器都生效）默认以 XWayland 运行；同时保留移除该参数后测试原生 Wayland 的手段。
- 需要注意的冲突：XWayland 模式下 Electron 的 `globalShortcut` 走 X11 键抓取，**在焦点位于原生 Wayland 应用时可能收不到按键**；Electron 官方文档给出的 Wayland 方案是 Chromium 的 `GlobalShortcutsPortal`（通过 `app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal')` 启用，并按 `desktopName` 申请 portal 权限）。两者组合是否可用、以及 GNOME/KDE 的 portal 行为，必须做单独技术验证（见 Phase 2 与第 6 节风险 2）。
- `selection-hook` Linux 能力边界（来自其 `docs/LINUX.md`）：
  - 通用：只读取 PRIMARY selection；无剪贴板回退；`writeToClipboard/readFromClipboard` 在 Linux 恒失败；**不提供选区分框坐标**（`startTop` 等恒为 `-99999`，`posLevel` 最多 `MOUSE_SINGLE`/`MOUSE_DUAL`），Dictol 工具会退化到鼠标/光标位置定位；
  - X11：选区监听、输入事件、光标位置、程序名（`WM_CLASS`）、窗口矩形均可用；输出来源坐标需用 Electron `screen.screenToDipPoint()` 转换（当前 `selection-position.ts` 已对非 macOS 这么处理，可复用）；
  - Wayland：选区监听依赖 `ext-data-control-v1`/`wlr-data-control`，**GNOME/Mutter 不支持 data-control，实时划词在 GNOME Wayland 上不可用**；KDE/Hyprland/Sway/wlroots/COSMIC 支持；输入事件依赖 `/dev/input/event*`（通常需加入 `input` 组），无权限时退化为仅 data-control 延迟检测；不给程序名，无法按程序排除；光标位置在 KDE/Hyprland 准确，其他依赖 XWayland fallback 可能冻结。
- 结论：**Debian 13 + X11 会话是完整支持目标；Wayland 会话需要分环境说明限制**（GNOME Wayland 没有跨应用划词；KDE 等可以划词但无程序名；弹窗定位依赖 XWayland）。桌面环境优先级按当前需求确定为 **KDE（Wayland 下走 XWayland）与 XFCE（X11）优先**；GNOME 的托盘/桌面集成不作为验收目标，GNOME Wayland 的限制仅记录。另外即使 X11 会话，也可考虑未来给 Wayland 用户提供“复制后快捷键查词/翻译”或基于剪贴板的降级入口。

### 3.3 托盘、窗口与桌面集成

- 托盘：Electron 在 Linux 上使用 DBus `StatusNotifierItem`，不依赖 `libappindicator`，但 GNOME 默认无托盘区（需要 AppIndicator 扩展），KDE/XFCE 等通常可用。按当前决策，**托盘与桌面集成优先面向 KDE 和 XFCE，GNOME 托盘不作为验收目标**；GNOME 下若托盘不可用则按无托盘退出策略处理。当前 `TrayManager` 用 `click` 事件弹菜单的方式在 Linux 上很可能无效，Linux 分支应调用 `tray.setContextMenu(menu)`。
- 主窗口标题栏/任务栏/弹窗外观：renderer 的 `WindowTitleBar` 始终存在，带拖拽区域与导航/布局按钮；Linux 上的标题栏、任务栏图标/分组、弹窗行为由用户在 KDE/XFCE 实机、其他本地计算机和虚拟机上进一步验证，再决定最终方案。Linux 上需要实测以下两种方案并选一：
  - 保留原生窗口边框，同时让 `WindowTitleBar` 退化为纯应用工具栏/去掉拖拽区域，避免双标题栏和拖拽冲突；
  - 或使用无边框窗口 + 自绘最小化/最大化/关闭按钮（需新增 IPC 与渲染按钮），同时确认 Wayland/X11 下的窗口拖动与最大化行为。
  建议先以“原生边框 + 工具栏”降低风险，验收外观后再决定是否做自绘。
- 窗口图标与桌面文件：恢复 Linux 主窗口 `icon`；`.desktop` 提供 `Icon`、`MimeType=x-scheme-handler/dictol`、`Categories`、`StartupWMClass`，并使用 `syncDesktopName` 使 `app_id` 与 `.desktop` 一致。
- 深链接：首次启动可从 `process.argv` 解析，二次启动通过 `second-instance` 参数解析（现有代码已支持）；**优先通过 `.deb` 安装的 `.desktop` MimeType 注册**，安装后需验证 `xdg-open dictol://...`，必要时提供 `xdg-mime default dictol.desktop x-scheme-handler/dictol` 的说明或用 `afterInstall` 处理。AppImage 的桌面文件/深链接集成作为次要事项，未安装 `.desktop` 时不可用需注明。
- 系统 TTS/翻译：Linux 上 `window.speechSynthesis` 依赖 Chromium 与 speech-dispatcher/语音引擎，Debian 最小安装通常无音色（返回空数组）。**按当前决策，不要求为系统 helper 做 Linux 等价实现**：Phase 1 在 Linux 上隐藏/禁用“系统朗读”并保留在线 TTS，后续按需接入其他 TTS 后端；系统翻译在 Linux 上保持禁用，在线翻译服务已覆盖。
- 凭证分层策略（按当前产品决策）：
  - **Linux AI/翻译 key**：明文保存为 JSON（`ai-credentials.json` / `translation-credentials.json`，文件权限 0600，位于 userData）；不依赖 Secret Service/KWallet，设置页在 Linux 上明确提示“API Key 以明文保存在本机用户数据目录”。与 Ciyue 的 AI/翻译 key 做法一致（Ciyue 的 AI provider `aiProviderConfigs` 与翻译源 key 也是明文 `shared_preferences`）。
  - **Windows/macOS**：继续使用 Electron `safeStorage` 加密，读取兼容旧版加密字符串格式；Linux 若已有旧加密文件且密钥环可用也兼容读取。
  - **在线 TTS key**（`lib/tts-credentials.ts`）：仍走 `safeStorage`，无密钥环时保存失败并保留清晰报错；KDE 使用 `kwallet`/`kwallet5`/`kwallet6` 后端，XFCE 需要 `gnome-keyring`/Secret Service，需在目标机实测 `safeStorage.getSelectedStorageBackend()`。后续接入其他 TTS 后端时再决定是否调整。
  - **参考 Ciyue**：`simple_secure_storage` 在 Linux 用 libsecret（`secret_password_store_sync`/`lookup_sync`）、Windows 用 Credential Manager（`CredRead`/`CredWrite`）、macOS 用 Keychain（`SecItem*`）；但只用于 Forvo TTS key 与云同步凭据。
- Fork 与分发命名：原仓库已归档，当前 fork 默认沿用 `Dictol` / `com.dictol.app` / `dictol://` 作为个人与本地构建标识，减少已有配置/深链接/桌面文件改动；若未来公开发布 `.deb`，需履行 AGPL-3.0 对应源码义务，并评估是否按原 `TRADEMARK.md` 的主张更改产品名/appId/图标/scheme（该声明法律效力有限，但平台投诉仍有处理成本）；公开分发前再决策，不阻塞个人移植工作。

### 3.4 现有测试与 CI 约束

- `tests/build/build-pipeline.test.mjs` 直接断言 `getBuildTarget`、`buildApplication` 的平台分支，`tests/build/release-workflow.test.mjs` 断言 release matrix 仅包含 mac/win；加入 Linux 后必须同步更新测试。
- 现有 OCR 测试只覆盖 `darwin`/`win32`，Linux 需新增能力降级/加载器兜底测试，以及构建脚本、打包配置的 Linux 用例。
- `.github/workflows/release.yml` 的发布步骤写死三个资产文件名；加入 Linux 后要扩展矩阵、构建环境（建议容器固定 glibc 基线）和 SHA256SUMS 校验。

### 3.5 补充调研：Ciyue 的 Android OCR 与 PP-OCR ONNX 路线

结论：**识别环节可以通过主动引入 ONNX 模型解决，且比 Tesseract 更适合 Dictol**；但需要把“ONNX 识别”和“Linux 截屏/选区链路”分开做。Ciyue 的实现证明 PP-OCR + ONNX Runtime 的离线方案可行，但它是 Android-only，不能直接复用到 Linux。

- **Ciyue 现状**
  - `lib/services/image_ocr.dart`、`lib/services/screen_ocr.dart` 都写死 `Platform.isAndroid`；桌面端（Linux/macOS/Windows）目前未启用图片 OCR / 屏幕 OCR。
  - Android 实现在 `android/app/src/main/kotlin/org/eu/mumulhl/ciyue/screenocr/`，使用 ONNX Runtime Android 1.28.0（`com.microsoft.onnxruntime:onnxruntime-android`）运行 PP-OCR 模型；APK 不内置模型，`assets/ppocr/` 只有 LICENSE/NOTICE。
  - 模型来源（见 `assets/ppocr/NOTICE`）：`det.onnx` 为 `PP-OCRv6_tiny_det`，识别模型包括 `PP-OCRv6_small_rec`、`PP-OCRv6_tiny_rec` 以及西里尔/韩文/天城文/拉丁等 PP-OCRv5 mobile rec 模型，均为 Apache-2.0；模型通过资源仓下载或用户导入。
  - 模型包规范：规范化后目录含 `det.onnx`、`rec.onnx`、`keys.txt`；导入时支持含 `det.onnx`、识别 `.onnx` 和 `inference.yml` 的文件夹/ZIP，从 `inference.yml` 的 `PostProcess.character_dict` 生成 `keys.txt`（末尾追加 CTC blank）。
  - 识别管线（`OcrEngine.kt` / `PaddlePostprocess.kt` / `OcrTokenizer.kt`）：
    1. 检测：最长边缩放到不超过 1024，宽高取 32 的倍数，BGR + ImageNet 均值/方差归一化，输入 DBNet 检测模型；
    2. 检测后处理：概率图阈值化、连通域、最小外接旋转矩形、unclip 扩展、按阅读方向排序；
    3. 识别：检测框透视变换（warpQuad）为高 48、最大宽 3200 的条带，RGB 归一化到 `[-1, 1]`，输入识别模型；
    4. CTC greedy decode，按时间步峰值分配字符框/Voronoi 单元；多个启用的识别模型对同一行分别识别，取平均置信度最高者；按文字系统选择分词 locale（Android 用 `BreakIterator`，拉丁按空格、CJK 按语言分词）。
- **能复用什么、不能复用什么**
  - 可复用的是模型选型、模型包格式、后处理/解码算法和测试用例思路；Ciyue 的 Kotlin/Android `Bitmap`、`MediaProjection`、`BreakIterator`、Java ONNX Runtime 绑定都不能直接用于 Electron/Linux。
  - **ONNX 不能解决截图获取**：Ciyue Android 用 MediaProjection / 无障碍截图；Dictol Linux 需要 Electron `desktopCapturer`、X11 抓屏或 Wayland portal/外部工具（见 Phase 3），这是独立于模型的技术风险。
- **Dictol Linux 的模型与推理选型**
  - 模型分发：建议**内置一套默认小模型**（`PP-OCRv6_tiny_det` + 中英通用识别模型，Apache-2.0，随包附带 LICENSE/NOTICE 与 SHA-256），保证 `.deb` 安装后截图 OCR 开箱可用；同时保留模型目录/导入机制，后续可支持用户替换或增加多文字系统模型。需在构建产物中控制模型体积并记录校验和。
  - 推理后端（三种候选，需先做 spike）：
    - **`onnxruntime-node`（优先验证）**：官方 N-API 预编译包支持 Linux x64/arm64、Node 16+/Electron 15+；在 Node/Worker 线程中用 TypeScript 做预处理和后处理，可直接复用现有 worker 架构和 `sharp`（已依赖）做图像解码/缩放。代价是需要把原生库加入依赖并处理 electron-builder `asarUnpack`、平台裁剪与 glibc 基线。
    - **Rust NAPI 模块（`native/ocr/linux`）**：使用 `ort` crate（ONNX Runtime Rust 绑定）或链接 `libonnxruntime`，与当前 Windows Rust OCR 的 NAPI 形态一致、性能更可控；但构建链更重（`ort` 预编译 x86-64 默认要求 x86-64-v3 基线，需确认目标 CPU 兼容性；CI 需要下载/缓存 ORT）。可作为成熟方案或后续优化。
    - **Tesseract CLI**：系统依赖少写代码但需用户安装 `tesseract-ocr` 与语言包，框/字符坐标和排版能力较弱；只保留为降级/兜底，不作为首选。
    - 纯 Rust `tract` 无外部 ORT 依赖，但需先验证 PP-OCR 模型算子兼容性，风险较高，仅作备选。
  - 接入方式：新增 Linux OCR 分支（模块或 `@dictol/ocr-native` 的 Linux 导出），把检测/识别结果转换为现有 `OcrObservation` 契约（注意 `src/main/ocr/ocr-text.ts` 中行/字符框采用归一化 bottom-left origin、`quad` 采用 top-left origin 的约定），从而复用 `selectOcrTextHit`、`ai-ocr.ts`、`ocr-translation`、`screenshot-ocr`、`clipboard-translation` 等上层；中文分词可复用现有 `Intl.Segmenter` 或移植 Ciyue 的 `OcrTextScript`/`OcrTokenizer` 思路，不依赖 macOS NaturalLanguage。
  - 性能与体验：ONNX session 在 worker 中懒加载并按模型配置缓存；截图翻译只对选区识别，减少推理解码范围；悬停 OCR 需要低延迟的非交互截图，Wayland portal 的授权/弹窗不适合高频触发，可先只支持截图翻译/静默 OCR，悬停 OCR 视截图后端能力开放。

### 3.6 KDE Wayland 截图与 Spectacle 集成（补充调研）

本机 Debian 13 已安装 `kde-spectacle 4:6.3.5-2`、`xdg-desktop-portal 1.20.3`、`xdg-desktop-portal-kde 6.3.5-1`。经查看 Spectacle 源码与本地 CLI/DBus 定义：

- **Spectacle 没有导出插件 API**：`ExportManager` 的导出动作是固定枚举，没有 `QPluginLoader`/外部命令扩展点；但 `ExportMenu` 的外链应用列表有现成的发现机制：
  - 打开 Export 菜单时通过 `KApplicationTrader::queryByMimeType("image/png")` 枚举所有 `.desktop` 中声明支持 `image/png` 的已安装应用，点击后先保存截图，再用 `KIO::ApplicationLauncherJob` 以文件 URL 启动该应用；另有 “Other Application…” 入口。
  - 因此**不需要修改 Spectacle 源码/打包补丁**：只要 Dictol 安装一个声明 `MimeType=image/png` 的桌面条目（推荐独立条目如 `dictol-ocr.desktop`，`Exec=dictol --ocr-image %U`，或按需在主条目追加 `image/png`），就会自动出现在 Spectacle 的 Export 列表。注意：菜单只查精确的 `image/png`，不是 `image/*`；应用列表在同一 Spectacle 进程内只构建一次，安装后需重启 Spectacle（或刷新 `ksycoca`）；该条目也会进入 PNG 的“打开方式”列表（是否可用 `NoDisplay` 隐藏需实测）。
  - 这也意味着无需、也不建议修改 Spectacle 本体来硬编码 Dictol 导出项：维护 KDE 源码分支/打包、只覆盖 KDE 且跟随 KDE 升级的成本高；优先使用现有 Export 发现机制或 CLI/DBus 调用。
- **Dictol 可主动调用 Spectacle**：
  - CLI：`spectacle -r --region -b --background -o <file>` 支持交互选区并保存到指定文件后退出（本机 `spectacle --help` 已确认选项存在；需在 Plasma 6.3.5 Wayland 实测组合与取消行为）。
  - DBus：`/usr/share/dbus-1/interfaces/org.kde.Spectacle.xml` 提供 `RectangularRegion(includeMousePointer)` 方法及 `ScreenshotTaken(fileName)` / `ScreenshotFailed(message)` 信号；可由 Electron 主进程通过 DBus 触发并等待文件名。
  - 这条路径让 KDE Wayland 用户按下 Dictol 的截图翻译快捷键后直接进入 Spectacle 的选区界面，无需依赖 Dictol 自己实现 Wayland 截图，也不需要用户手动从 Spectacle 菜单导出；需处理进程超时/取消/临时文件清理，且若用户未安装 Spectacle 要回退到 portal。
- **通用跨桌面 KDE/GNOME 方案**：`org.freedesktop.portal.Screenshot`（`interactive` 参数）返回图片文件 URI，可由 Electron 主进程通过 DBus 发起；这是 GNOME/KDE Wayland 都存在的标准接口，但使用系统选择 UI、可能有授权/确认流程，适合作为 Wayland 通用后端而非追求 Dictol 自绘选区。
- **Wayland 下 KDE 工具为何能截屏**：Wayland 安全模型禁止普通客户端直接读取屏幕缓冲或全局窗口信息，截屏必须由合成器（KWin）完成。Spectacle 的 `.desktop` 声明了 `X-KDE-DBUS-Restricted-Interfaces=org.kde.KWin.ScreenShot2`，可直接调用 KWin 的 `org.kde.KWin.ScreenShot2` DBus 截图效果接口（KWin 校验调用方授权），KWin 采集画面后通过传入的 fd/pipe 将图像返回给 Spectacle；`xdg-desktop-portal-kde` 也声明同一受限接口，把它封装为 `org.freedesktop.portal.Screenshot` 提供给普通应用（并按 portal 规则处理用户授权）。因此 Dictol 作为普通第三方应用应通过 portal 或委托 Spectacle 截图，而不是依赖 KWin 私有受限接口。
- **建议的截图后端分层**：`portal Screenshot`（Wayland 通用） → `Spectacle CLI/DBus`（KDE Wayland 增强，可自动探测） → `X11/XWayland desktopCapturer` 自绘选区（X11 最佳体验） → 文件导入/外部工具兜底；同时支持桌面条目来源（Spectacle Export、文件管理器“打开方式”）。Dictol CLI/Deep Link 解析需要支持 `--ocr-image <file|file://...>`，并在单实例 `second-instance` 路径中排队处理图片任务，而不是只激活主窗口。

### 3.7 Wayland 窗口定位与 KDE 全局快捷键补充结论

- **KDE Wayland 全局快捷键由 KDE 管理**：Electron 官方文档说明 Wayland 下 `globalShortcut` 通过 `org.freedesktop.portal.GlobalShortcuts` 绑定；`GlobalShortcutsPortal`/`GlobalShortcutsPortalPreferredTrigger` 默认开启（以实际 Electron 44 验证为准）。KDE 的 portal backend（本机 `xdg-desktop-portal-kde` 含 `xdp-kde-GlobalShortcuts`）会静默绑定并把条目放进 KDE 系统设置的快捷键页，用户可在那里修改；因此 Dictol 注册的快捷键只是首选值，最终由 KDE 持有。必须配置与 `.desktop` 文件精确匹配的反向域名 `desktopName`，否则 portal 身份无法解析（GNOME 50 会静默拒绝；KDE 也依赖该身份）。
- KDE 本机还运行 `org.kde.kglobalaccel`（`kwin_wayland` 提供 `/kglobalaccel` 上的 `org.kde.KGlobalAccel` DBus 接口，`kglobalacceld` 已安装）。这是 KDE 私有/生态内快捷键机制，非 KDE 应用可通过 DBus 直接注册动作，但接口文档和协议面向 KDE 库，维护成本高于 portal；仅在 Electron 的 portal 路径无法满足（例如需要与 XWayland 模式配合）时作为 KDE 专用 fallback 评估。
- **窗口绝对定位**：Wayland 的 xdg-shell 协议本身不提供客户端设置顶层窗口全局坐标的能力，KDE 也没有面向第三方应用的通用私有“定位 API”：
  - **layer-shell**（`zwlr_layer_shell_v1`）：KWin 支持，Plasma 6 的 panel/侧栏/KRunner/Yakuake 已改用 layer-shell（本机已安装 `layer-shell-qt`/`libgtk-layer-shell0`），它可以通过锚点、margin、layer、output 定位覆盖层。但它不是 Electron/Ozone 的 BrowserWindow 能力，要使用必须创建原生 Wayland surface 并自行承载/实现弹层 UI（无法直接把 Electron WebContents 挂进外部 wl_surface），且 GNOME 不支持 layer-shell；对需要键盘焦点的解释/翻译窗语义也不自然。
  - **xdg_popup + xdg_positioner**：Wayland 官方为菜单/tooltip 设计的相对定位机制，同样需要父 surface 和 seat serial，Electron 未暴露。
  - **KWin Scripting / 窗口规则**：KWin 脚本可操作窗口，但 Plasma 6 下 `frameGeometry` 可写性在不同版本/场景存在争议，需安装并激活 KWin 脚本、存在窗口映射后再移动的竞态与闪烁，属于不稳定的 KDE 私有绕过，不适合作为核心方案。
  - **Plasma 私有协议**（`org_kde_plasma_shell` 等）面向 plasmashell/KRunner 等 Plasma 组件，不是第三方应用公开的窗口定位接口。
- 结论：**现阶段 KDE Wayland 下最务实的是让 Electron 继续走 XWayland（`--ozone-platform=x11`）**，使 `setBounds` 绝对定位可用；划词仍可由 `selection-hook` 的 Wayland 后端直接读取 PRIMARY/data-control；全局快捷键另行通过 portal（或 KDE 专用的 KGlobalAccel fallback）注册，不能依赖 XWayland 下 Electron 的 X11 键抓取。原生 Wayland UI 若要长期支持，需要把弹层迁移到原生 surface（layer-shell/xdg_popup）或等待 Electron/Ozone 提供相应能力，属于后续架构工作。

## 4. 目标架构建议

### 4.1 引入统一能力模型，避免继续散落平台判断

在主进程定义并计算 `PlatformCapabilities`（例如 `selectionHook`、`ocr`、`screenshotOcr`、`accessibilityContext`、`editableReplacement`、`doubleCopy`、`systemTts`、`systemTranslation`、`tray` 等项及限制文案），通过 preload/IPC 暴露给 renderer，设置页和入口按能力显示/禁用，而不是简单 `platform === 'darwin' | 'win32'`。平台仍用于快捷键显示、标题栏样式等“表现层差异”，但功能可用性以能力为准。这样 Linux Phase 1 的已知缺口可以明确降级，后续接入 Linux 原生实现时也不需要在 renderer 到处加平台分支。

### 4.2 原生模块加载器兜底

- `@dictol/accessibility-native/index.js` 增加与 `@dictol/ocr-native` 类似的平台/文件存在性判断：无可用 prebuild 时导出契约兼容的降级实现（`readAccessibleText`/`readAccessibleSelection` 异步返回 `{ failure: 'unsupported-platform' }`，`captureEditableSelection` 返回 `{ failure: 'unsupported-platform' }`，`replaceEditableSelection` 返回 `{ status: 'rejected', failure: 'unsupported-platform' }`，`releaseEditableSelection` 空操作，`startDoubleCopyMonitor` 返回 `false`，`getCopyState` 返回 `null`）。这同时消除 Linux 启动崩溃，也让能力层可以探测模块是否真正可用。
- `@dictol/ocr-native/index.js` 在 Linux 保持空导出或导出明确的禁用能力；上层在调用前检查能力，避免把 `undefined` 当函数调用。后续接入 Linux OCR 时再新增 `linux` 分支的导出契约。

### 4.3 Linux 平台行为策略

- 启动与弹出层：默认通过 `.desktop`/`executableArgs` 传 `--ozone-platform=x11`（X11 会话无影响，Wayland 下走 XWayland），确保弹窗定位正确；是否提供原生 Wayland 模式待 spike 后决定，初期不做自动探测切换（避免不可控的显示后端差异）。
- 配置默认值：Linux 不默认使用 Windows OCR 配置；为 Linux 定义独立的缺省（OCR 未实现时能力关闭），并调整 `parseConfig` / `OcrController` 的 Linux 分支。
- 取词：恢复 `selectionHookService.getCapabilities()` 的 Linux 分支，展示 X11/Wayland/GNOME Wayland/输入设备权限等限制；程序排除列表在 Wayland 失效时明确提示；默认不注册不可用的 OCR 快捷键（或注册后提示不可用，优先不注册）。
- 关闭与托盘：托盘创建成功时保持现有行为；Linux 下调用 `setContextMenu` 并验证 GNOME/KDE/XFCE；托盘不可用时不要拦截 `window-all-closed` 的默认退出（或提供“关闭主窗口”与“退出”的明确语义）。

## 5. 分阶段实施计划

### Phase 0：范围确认与基线确认

- 确认范围与命名策略：不强制使用原作者 `AGENTS.md`/`exec-plans`/`histories` 流程，本计划直接维护在 `docs/debian-linux-port.md`；确认是否公开发布 `.deb`（决定是否改名/换标识），个人/本地构建沿用现有 `Dictol`/`dictol://`。
- 在干净的 Debian 13 环境确认工具链：Node（按 `.nvmrc` 或保证 `>=24`，Debian 仓库自带版本可能不满足）、npm、Rust stable（`Cargo.toml` 要求 `rust-version = 1.85`、edition 2024）、`gcc/g++`、`make`、`python3`、`tar`、`pkg-config`；若需重编 `selection-hook` 还需 `libevdev-dev`、`libx11-dev`、`libxtst-dev`、`libxfixes-dev`、`libwayland-dev`。
- 确认目标基线：优先 Debian 13 amd64；是否支持 Debian 12 与 arm64 作为 Phase 4 决策项（主要受 `selection-hook` prebuild glibc 和构建机 glibc 限制）。

### Phase 1：构建、打包与主进程可用（核心目标）

1. **构建目标与脚本**
   - `scripts/build-target.mjs`：增加 `linux-x64` → `x86_64-unknown-linux-gnu`（以及可选的 `linux-arm64` → `aarch64-unknown-linux-gnu`），宿主校验允许 Linux。
   - `scripts/build-native-dependencies.mjs`、`scripts/build-native.mjs`：支持 Linux 目标；跳过 system-translation；`native/accessibility`、`native/ocr` 的构建脚本在当前无 Linux 实现时明确跳过或构建降级产物，而不是误走 Windows 分支。
   - `scripts/build-native.mjs` 的 Windows 导出校验保持仅 Windows 执行；Linux 增加对应 ELF 文件与导出校验（mdict 至少包含 `Mdx/Mdd/MddList/DidxIndex/Ld2/hashFile`）。
   - `scripts/stage-sharp-native.mjs`：允许 `linux-x64` / `linux-arm64`，并校验 `@img/sharp-*` 与 `@img/sharp-libvips-*` 存在且版本一致。
   - 恢复 `scripts/build-linux.mjs`，接入 `build-application.mjs` 的 `linux` 分支（不暂存 system-translation，按平台传 `--linux --x64/--arm64`）。
   - `package.json`：`os` 增加 `linux`；增加 `build:linux`、`build:native:linux:x64`（可选 `arm64`）；配置 `desktopName`。
2. **原生产物**
   - `native/mdict`: 增加 Linux NAPI 目标与 `wrapper.js` 映射，构建并纳入仓库/CI 产物。
   - `native/hunspell`: 在 Linux 上执行构建，验证生成 `prebuilds/linux-x64/hunspell.node`；修正 `build.mjs` 使用目标架构而非宿主架构计算 prebuild 目录（至少不阻碍当前宿主构建）。
   - `native/sqlite-simple`: 恢复 Linux `libsimple.so`（建议从上游 v0.7.1 重新获取并按旧 README 校验 SHA-256），更新 `README.md`。
   - `adblock-rs`: `build-adblock.mjs` 支持 Linux 目标并校验 ELF。
   - `native/accessibility/index.js`：实现缺失 prebuild 时的契约兼容降级；`native/ocr/index.js` 保持/完善 Linux 空实现。
3. **原子打包配置**
   - `electron-builder.yml` 恢复并重写 `linux` 段：第一版聚焦 `target: [deb]`（AppImage 作为可选后续目标，不恢复 snap）；`icon: build/icon.png` 或标准尺寸图标目录；`category: Utility`；正确 `maintainer`；`desktop.entry` 加 `MimeType: x-scheme-handler/dictol`、`Name`、`Comment`、`StartupWMClass`；`syncDesktopName: true`；`executableArgs: ['--ozone-platform=x11']`（验证其在 `.deb` 生成的 `.desktop` 生效）；`deb.depends` 在默认依赖基础上补齐 `libevdev2`、`libwayland-client0`、`libxfixes3` 等；OCR 模型方案若采用内置 ONNX 模型则不需要 `tesseract-ocr` 依赖。
   - Linux 平台 `files` 过滤：包含 Linux 的 `@dictol/mdict-native`、`@dictol/hunspell-native`、`selection-hook/prebuilds/linux-*`、`better-sqlite3/prebuilds/linux-*.node`、`@img/sharp-linux-*`、`@img/sharp-libvips-linux-*`、adblock-rs；排除 darwin/win32 的 .node 与 `@dictol/macos-native/prebuilds`；保留 `@dictol/macos-native/index.js` 包壳（被 window-manager 导入）；不打包 `native/**`、`scripts/**`、`docs/**` 等；`extraResources` 继续复制 ecdict、sqlite-simple、hunspell licenses，afterPack 裁剪 sqlite-simple。
   - `asarUnpack` 覆盖 Linux 原生模块路径；确认 `better-sqlite3`、`sharp`、`selection-hook`、`adblock-rs` 的预编译产物均解包。
   - 扩展 `scripts/strip-macos-signatures.mjs`（或新增独立 afterPack 钩子）：Linux 分支做 ELF 架构与期望模块校验（mdict、hunspell、selection-hook、better-sqlite3、sharp、adblock-rs；accessibility/ocr 若未实现则验证降级策略），并裁剪 `sqlite-simple` 仅保留目标架构；不再对 Linux 抛“Unsupported package platform”。
4. **主进程与渲染器适配**
   - `selection-hook-service.ts`：恢复 Linux `getCapabilities()`（`linuxGetEnvInfo()`、X11/Wayland 限制文案）；确保 `start()` 失败时不会崩溃，能力提示正确显示。
   - `window-manager.ts`：Linux 主窗口恢复图标、确定标题栏方案；检查弹窗窗口参数（透明、置顶、跳过任务栏、失焦）在 Linux X11 的实际表现，必要时用窗口 `type` 或去掉平台无效参数。
   - `tray-manager.ts`：Linux 使用 `setContextMenu`，处理托盘创建失败/无托盘环境；验证关闭主窗口后的行为。
   - `deep-link.ts` + `.desktop`：Linux 协议注册与 `second-instance`/首次启动参数实测；AppImage 限制记录。
   - `app-config.ts` / `OcrController` / `OcrSettingsPage` / `SystemVoiceSettings` / `WordCaptureSettingsPage`：能力开关与 Linux 文案；Phase 1 禁用悬停 OCR、截图翻译、静默 OCR、剪贴板图片 OCR、系统朗读、系统翻译、翻译并替换、双按复制，并隐藏/禁用对应入口和默认快捷键；恢复 Wayland 程序排除提示。
   - 凭证保存：Linux AI/翻译 key 走明文 JSON（0600）无需密钥环，验证保存/读取/设置页提示；在线 TTS key 仍依赖 `safeStorage`，保留无密钥环时的清晰报错并记录 KDE/XFCE 实测后端。
   - TTS/翻译：`isSystemTranslationAvailable()` Linux 为 false 的行为在 UI 上明确降级，不留下“可用但点击失败”的入口。
5. **验证与 CI**
   - 本机构建验证：
     - `npm run build:native -- --platform linux --arch x64`
     - `npm run build:electron -- --platform linux --arch x64 -- --dir`
     - `npm run build:linux`（第一版至少生成 `.deb`；AppImage 可后置）
   - 在干净 Debian 13 容器/虚拟机验证 `.deb`：`dpkg-deb -I`、`apt-get install --dry-run`、实际安装与启动、桌面图标/文件关联、托盘、深链接、主窗口、词典导入/搜索、SQLite simple 扩展、Hunspell、生词本导出、Web 服务、在线词典、AI/翻译（可 mock 或配置测试）、划词工具栏（X11）、快捷键；
   - 校验包内不存在错误平台 `.node`，`ldd`/`readelf` 确认运行时库和 glibc 版本基线；
   - 更新 `tests/build/build-pipeline.test.mjs`、`tests/build/release-workflow.test.mjs`，新增能力降级/加载器测试；
   - `.github/workflows/release.yml` 增加 Linux x64 任务与 `.deb` 产物校验和 SHA256SUMS（AppImage 可选后置；建议在固定版本 Debian 容器中构建，保证 glibc 符号版本可追溯到目标发行版）。

**Phase 1 分步实施（建议按 1a→1d 逐段确认，每段可独立验证）**：

- **1a 构建链与原生加载**：`build-target`/`build-native-dependencies`/`build-native`/`build-application`/`build-linux`/`package.json`；`native/mdict` Linux 目标、`hunspell`/`sqlite-simple`、`accessibility`/`ocr` 加载器降级；目标先产出可启动的开发构建。
- **1b 主进程与渲染能力层**：统一能力模型与 Phase 1 降级（禁用 OCR/系统朗读/系统翻译/翻译替换/双按复制等不可用功能）；恢复 `selection-hook` Linux 能力判断；窗口/托盘/深链接；验证已改的 Linux AI/翻译明文凭证。
- **1c `.deb` 打包与桌面集成**：`electron-builder.yml` Linux 段、files/asarUnpack/afterPack、`.desktop`/图标/依赖、产出可安装 `.deb`。
- **1d 验证与 CI**：本机与干净 Debian 13 KDE/XFCE 验证；更新 `tests/build/*` 并新增能力降级测试；按需扩展 release workflow。

**Phase 1 验收标准**：在 Debian 13 的 KDE（Wayland 下走 XWayland）与 XFCE（X11）上，从 `.deb` 安装后，核心查词、词典导入/浏览/索引、Hunspell、生词本/摘抄、Web 服务、在线词典、AI、在线翻译/在线朗读可用；划词工具栏/选区翻译/剪贴板翻译/主窗口快捷键可用；标题栏、任务栏图标/分组和弹窗行为由用户在 KDE/XFCE 实机、其他本地计算机及虚拟机上验证并确认；不支持的 macOS 专属/Linux OCR 功能以明确能力提示禁用，不出现启动崩溃或静默失败。

### Phase 2：Linux 原生体验补全（按需）

- **AT-SPI2 辅助功能**：评估并实现 `@dictol/accessibility-native` 的 Linux 后端（libatspi/DBus），覆盖选区上下文读取（`readAccessibleSelection`）、可选悬停取词语境、双按复制监控、翻译并替换；同时验证 Chromium/GTK/Qt 应用的覆盖面与延迟。
- **其他 TTS 后端**：按用户方向另行接入其他 TTS 后端（不要求实现 speech-dispatcher/espeak-ng 系统 helper）；系统翻译仍保持禁用。
- **Wayland 深入验证**：验证 XWayland 下的 globalShortcut 是否覆盖原生 Wayland 应用焦点，评估 `GlobalShortcutsPortal`（含 `desktopName`/portal 身份）、selection-hook keyboard 事件复用等方案；明确 GNOME Wayland/KDE Wayland 的支持矩阵；必要时提供“复制后快捷键查词/翻译”等降级入口。
- **桌面集成打磨**：托盘在不同桌面环境的可用性与关闭策略、深链接安装脚本、窗口标题栏样式、多显示器/HiDPI 缩放、输入法（fcitx5/ibus）与字体。

### Phase 3：Linux OCR 与截图功能（优先 PP-OCR ONNX 模型）

- **技术选型（详见 3.5）**：识别采用 PP-OCR ONNX 模型 + ONNX Runtime（`det.onnx` 检测 + `rec.onnx` 识别 + `keys.txt` 字典），优先验证 `onnxruntime-node`（或 Rust `ort` NAPI 模块），不再把 Tesseract 作为主方案。内置默认中英小模型（Apache-2.0，附 LICENSE/NOTICE/SHA-256），并支持模型目录/导入扩展。
- **Phase 3 预研 spike（先做验证再集成）**：
  1. 在 Debian 13 的 Electron 44 主进程/Worker 中加载 `onnxruntime-node` 与 `PP-OCRv6_tiny_det` + 识别模型，跑通合成 PNG 的检测、识别、坐标映射；检查 `asarUnpack` 打包、`ldd`/glibc 基线、首次加载与单张推理耗时、安装包增量；
  2. 参考 `PaddlePostprocess.kt`/`OcrTokenizer.kt` 移植 DB 后处理、warp、CTC 解码与字符框/词切分到 TS/Rust，并用现有 `selectOcrTextHit`/`ai-ocr` 测试验证输出契约（bottom-left/quad 坐标约定）；
  3. 验证截图后端：X11/XWayland 下 Electron `desktopCapturer` + 自绘选区层的可行性与多显示器/HiDPI 缩放；Wayland 下 `xdg-desktop-portal` Screenshot；KDE 下 `spectacle -r -b -n -o` 或 DBus `RectangularRegion`；以及 `dictol-ocr.desktop` 被 Spectacle Export 列表自动发现的流程（见 3.6）；
  4. 确认 `onnxruntime-node` 与 Electron/Chromium 的 N-API 兼容性、CPU 指令集基线（尤其 `ort` 预编译的 x86-64-v3 风险）以及 Debian 13 实际运行。
- **实现内容**：
  - 新增 Linux OCR 后端与截图适配层（`OcrObservation` 契约），接入截图翻译、静默 OCR、剪贴板图片翻译；根据截图后端能力决定是否启用悬停读词（Alt+S/Alt+T，需要低延迟非交互截屏，Wayland 可能受限）；
  - 设置页增加 Linux OCR 模型信息/导入入口，能力模型根据“模型是否就绪 + 截图后端是否可用”动态开放功能；
  - 复用现有 `ocr-text.ts`、`ai-ocr.ts`、`ocr-translation.ts`、`screenshot-ocr.ts`、`clipboard-translation.ts`；补 Linux 单元测试与 Debian 13 KDE/XFCE 实测（GNOME 仅作补充记录）。

### Phase 4：分发与长期维护

- 评估 Debian 12（bookworm）支持：在 bookworm 容器中构建（glibc 2.36 基线），并为 `selection-hook` 从源码重编或使用兼容 prebuild；
- 评估 arm64（Debian arm64 设备）以及 AppImage/FUSE/AppArmor 兼容性；
- 持续在 release workflow 中加入 Linux 干净环境冒烟测试。

## 6. 风险与未验证项

1. **selection-hook glibc 基线**：上游 Linux prebuild 需要 `GLIBC_2.38`，Debian 12（2.36）无法加载；若确定支持 bookworm，需要验证在 bookworm 上从源码重建（依赖 X11/Wayland/evdev 开发包与 node-gyp），并纳入构建产物管理。
2. **Wayland 交互限制**：原生 Wayland 下弹窗定位不可用、GNOME Wayland 无 data-control 导致实时划词不可用、全局快捷键需 portal 且受 `desktopName` 约束；XWayland 下快捷键是否能覆盖原生 Wayland 应用焦点尚未在 Debian 13 实测，需 Phase 2 spike 给出结论。
3. **托盘与窗口行为**：托盘/桌面集成优先 KDE 与 XFCE，GNOME 不作为验收目标；Linux 上 `skipTaskbar`/`focusable`/透明窗口/置顶层级的行为需在 KDE（XWayland 或 X11）与 XFCE（X11）实测；标题栏方案（原生 vs 自绘）尚未定稿。
4. **OCR/辅助功能实现成本**：AT-SPI2 对 Chromium/GTK/Qt 的覆盖与权限/延迟不确定；PP-OCR ONNX 方案仍需验证 Linux 打包体积、模型分发/许可与推理性能，以及 Wayland 截图权限/portal 流程；截图链路才是 Linux OCR 的主要不确定项，不应在 Phase 1 承诺。
5. **构建机 glibc 与发行版兼容**：在 Debian 13（glibc 2.41）上编译的 Rust/C++ 原生模块可能使用新符号版本，只在更新的系统上运行；若需覆盖 Debian 12，应在较老基线容器构建，并验证 Electron 自身运行时要求。
6. **凭证明文与 TTS 密钥环**：Linux 的 AI/翻译 key 按决策明文存于 userData（0600），代价是同用户其他进程/备份可读取，依赖用户可随时撤销/轮换；在线 TTS key 仍受 `safeStorage` 限制，无密钥环环境无法保存，需在后续 TTS 改造时处理。
7. **打包依赖细节**：Debian 13 t64 包名通过 `Provides` 满足旧依赖名、以及 `libasound2`/`libgbm1`/`libsecret` 等是否齐全，必须以干净环境安装测试为准；AppImage 的 `libfuse2t64` 与 `.desktop` 集成（深链接、图标）需单独验收。
8. **未验证项**：当前工作区尚无完整 Linux 构建/运行验证；先前 shell 未将 `node`/`npm` 加入 PATH，需在执行阶段确认 Node（`.nvmrc` v26.7.0 或 >=24）与 Electron 运行环境，并在真实 Debian 13 KDE/XFCE 桌面验证运行时行为、依赖安装和 Wayland 交互。

## 7. 关键文件清单（实施时参考）

| 文件/目录 | 预期改动 |
| --- | --- |
| `package.json` | 增加 linux 平台、构建脚本、`desktopName` |
| `electron-builder.yml` | 恢复/重写 `linux`、`deb`、linux `files`/`asarUnpack`/`afterPack` 过滤与依赖 |
| `scripts/build-target.mjs`、`scripts/build-native-dependencies.mjs`、`scripts/build-native.mjs`、`scripts/build-application.mjs`、`scripts/build-linux.mjs` | Linux 目标、宿主与构建流程 |
| `scripts/stage-sharp-native.mjs`、`scripts/strip-macos-signatures.mjs`、`scripts/build-adblock.mjs` | Linux sharp 暂存、ELF 校验/裁剪、adblock Linux 目标 |
| `native/mdict/{build.mjs,package.json,wrapper.js}` | Linux NAPI 目标与加载映射 |
| `native/hunspell/build.mjs` | Linux 构建验证与架构目录修正 |
| `native/accessibility/index.js`、`native/ocr/index.js` | 无 Linux prebuild 时的能力降级；Phase 3 增加 Linux OCR（ONNX/PP-OCR）导出与模型适配 |
| `native/sqlite-simple/prebuilds/linux-*`、`native/sqlite-simple/README.md` | 恢复并记录上游库与校验和 |
| `src/main/ai-credentials.ts`、`src/main/translation/credentials.ts`、`src/main/lib/tts-credentials.ts`、`src/renderer/src/pages/settings/{AiLookup,Translation}SettingsPage.tsx` | Linux AI/翻译明文存储（已改，待验证）；TTS 保持 `safeStorage` |
| `src/main/selection-hook-service.ts` | Linux 环境能力与限制提示 |
| `src/main/window-manager.ts`、`src/main/tray-manager.ts`、`src/main/deep-link.ts`、`src/main/app-menu.ts` | 图标/标题栏/托盘/协议/菜单的 Linux 适配 |
| `src/main/app-config.ts`、`src/main/controller/ocr.ts`、`src/main/controller/word-capture.ts`、`src/main/controller/tts.ts`、`src/main/action/*` | 能力开关、默认配置与 Linux 降级 |
| `src/preload/index.ts`（及 tts preload） | 暴露能力模型 |
| `src/renderer/src/pages/settings/*`、`src/renderer/src/layouts/AppLayout.tsx`、`src/renderer/src/components/WindowTitleBar.tsx` | 按能力/平台显示入口与 Linux 文案 |

## 8. 当前实施状态（2026-12-29）

- **Phase 1a**：完成。`build-target`/`build-native-dependencies`/`build-native`/`build-application`/`build-electron` 支持 `linux-x64`；新增 `scripts/build-linux.mjs` 与 `build:native:linux:x64`/`build:linux`；`native/mdict` 增加 Linux NAPI 目标并生成 `prebuilds/linux-x64/dictol-mdict-node.linux-x64-gnu.node`；`native/hunspell` 在 Linux 生成预编译；`adblock-rs` 生成 Linux ELF addon；`native/sqlite-simple/prebuilds/linux-{x64,arm64}/libsimple.so` 已从历史恢复；`accessibility`/`ocr` 加载器补 Linux 降级并在 Linux 构建时跳过原生 addon；`stage-sharp-native` 支持 Linux；`strip-macos-signatures` 增加 Linux ELF 校验与 `sqlite-simple` 裁剪。
- **Phase 1b**：完成基础适配。新增 `src/shared/platform-capabilities.ts` 并暴露到 preload；Linux 禁用 OCR/悬停 OCR/截图翻译/静默 OCR/系统朗读/系统翻译/翻译并替换/双按复制，并隐藏或禁用对应 UI 入口、菜单和快捷键注册；恢复 `selectionHookService` Linux 能力判断（KDE Wayland 已在本机验证 `selectionHook` 可启动）；Linux AI/翻译 key 明文 JSON（0600），TTS key 仍走 `safeStorage`；托盘 Linux 使用 `setContextMenu` 且无托盘时关闭主窗口退出；主窗口恢复 Linux 图标；`desktopName` 统一为 `com.dictol.app`；Linux 默认 OCR 配置独立为 `{ engine: 'system' }`。
- **Phase 1c**：完成 `.deb` 打包。`electron-builder.yml` 增加 Linux 配置（`deb` 目标、桌面文件、scheme、图标、依赖、Linux 平台文件筛选、`--ozone-platform=x11`）；本机已产出 `dist/dictol_0.4.7_amd64.deb`，`dpkg-deb -I` 与 `apt-get install -s ./dist/dictol_0.4.7_amd64.deb` 依赖解析通过；unpacked 目录启动冒烟通过（生成 config/sqlite；无 `--no-sandbox` 亦可启动）。
- **Phase 1d（进行中）**：已新增/更新 `tests/build/build-pipeline.test.mjs`、`tests/main/linux-port.test.cjs`、`tests/main/credentials-storage.test.cjs`，相关测试、`npm run typecheck`、`npm run build` 通过。**待用户实机验收**：KDE/XFCE 上安装 `.deb` 后的标题栏/任务栏/托盘/弹窗、深链接 `xdg-open dictol://...`、划词工具栏、主窗口/选区快捷键、在线 AI/翻译/朗读请求；**待办**：`.github/workflows/release.yml` 增加 Linux `.deb` 产物与校验和任务（本次未改 CI），以及 Phase 2~4 的 AT-SPI/TTS/Wayland/OCR/arm64/AppImage。
- **本机构建备注**：Node v24.14.0 位于 `/home/yx/.workbuddy/binaries/node/versions/24.14.0/bin`（未在默认 PATH）；Electron 44.9.3 与 `fpm` 工具经 `cdn.npmmirror.com` 镜像缓存到本地；当前 shell 全局代理（`127.0.0.1:7654`）会干扰 Cargo/electron-builder 证书或镜像访问，运行原生构建/打包时可临时 `unset HTTP_PROXY HTTPS_PROXY ALL_PROXY GLOBAL_AGENT_HTTP_PROXY GLOBAL_AGENT_HTTPS_PROXY` 并设置 `ELECTRON_MIRROR`/`ELECTRON_BUILDER_BINARIES_MIRROR` 指向镜像。
| `.github/workflows/release.yml`、`tests/build/*` | Linux CI、产物校验、构建测试 |
| `docs/building.md`、`README.md`、`native/README.md` | Linux 构建/运行/限制说明 |

## 8. 常用排查命令（实施阶段）

```bash
# 目标环境与工具链
cat /etc/os-release && ldd --version | head -1
node -v && npm -v && rustc -V && cargo -V && gcc --version | head -1 && python3 --version

# 原生产物依赖与 glibc 符号基线
ldd node_modules/selection-hook/prebuilds/linux-x64/selection-hook.node
readelf -sW node_modules/selection-hook/prebuilds/linux-x64/selection-hook.node \
  | grep -o 'GLIBC_[0-9.]*' | sort -V | uniq | tail -3

# 构建与打包（实现后）
npm ci
npm run build:native -- --platform linux --arch x64
npm run build:electron -- --platform linux --arch x64 -- --dir
npm run build:linux

# 安装包检查（干净 Debian 13）
dpkg-deb -I dist/dictol_*.deb
dpkg-deb -c dist/dictol_*.deb | grep -E '\.node$|libsimple|\.desktop$'
apt-get install --dry-run ./dist/dictol_*.deb
xdg-mime query default x-scheme-handler/dictol
```

## 9. 参考资料

- `selection-hook` 包内 `docs/LINUX.md`（Linux X11/Wayland 能力、限制、Electron `--ozone-platform=x11` 建议、坐标转换说明）。
- `node_modules/electron/electron.d.ts` 中 `app.setDesktopName`、`BrowserWindow` 选项、`screen.screenToDipPoint`、`safeStorage`、`globalShortcut` 的说明。
- Electron 官方文档：`globalShortcut`（Linux Wayland 通过 desktop portal，`GlobalShortcutsPortal` 特性）、`app`（Linux `userData` 为 `$XDG_CONFIG_HOME/<应用名>` 或 `~/.config/<应用名>`，`setDesktopName` 与 portal 身份）、Linux 深链接教程。
- electron-builder v26 Linux 文档与本地 `node_modules/app-builder-lib/out/options/linuxOptions.d.ts`（`linux.executableArgs`、`syncDesktopName`、`deb.depends` 默认值）。
- 本机 `apt-cache show`（Debian 13 `libgtk-3-0t64` 等 `Provides` 关系、`libfuse2t64`）。
- 仓库历史提交 `9710587` 及其父提交中的 Linux 配置与脚本。
