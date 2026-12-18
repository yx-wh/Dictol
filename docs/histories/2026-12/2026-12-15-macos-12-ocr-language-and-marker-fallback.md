# macOS 12：OCR 语言过滤与反向选区重试

关联执行计划：[2026-12-13-macos-12-personal-build](../../exec-plans/active/2026-12-13-macos-12-personal-build.md)

## 结果与改动

- 合并主线 `ba74feb`：`ax_text_marker.h` 改用 `#ifndef` + `CFSTR` 补齐旧 SDK 缺失的 10 个属性宏，删除 dlsym 方案（`dlsym` 查找宏名永远返回 NULL，划词工具栏/双击复制/翻译并替换的选区上下文会静默失效）。顺带删除 `editable_replacement.m` 合并产生的重复 import。
- OCR 语言下拉按系统过滤：preload 暴露 `systemVersion`；`src/shared/ocr-settings.ts` 新增 `macOcrLanguageOptionsForVersion` 与 `normalizeMacOcrLanguage`。macOS 12（Vision Revision 2）隐藏日语、韩语，已保存的不支持语言回退显示为「自动」。
- 反向选区（macOS 12/13）：`AXTextMarkerRangeCreate` 构造后读不到文本时，交换 anchor/focus 再构造一次重试；`accessibility.m` 的 `selection_context_for_markers` 与 `editable_replacement.m` 的 marker 路径都已覆盖。macOS 14+ 继续走 `UnorderedTextMarkers` 排序接口，不受影响。

## 验证与剩余事项

- `npm run typecheck` 通过；新增 `tests/main/mac-ocr-language-options.test.cjs`（3 项）与 OCR 相关测试通过。
- macOS 12 真机验证划词工具栏、双击复制、翻译并替换三个功能恢复正常。
- 反向选区重试、多显示器截图与窗口截图待真机确认。
