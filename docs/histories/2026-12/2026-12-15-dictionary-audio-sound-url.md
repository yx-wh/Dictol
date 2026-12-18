# 修复词典内置音源（sound://）不发声、点击后白屏

- 完成日期：2026-12-15（2026-12-16 追加音源路径归一化与播放路径收尾，产物 `macos12-v0.4.10`、`macos12-v0.4.11`）
- 分支：`macos-12-support` 派生（`fix/dict-audio-sound-url`、`fix/dict-audio-c-normalization`），产物 `macos12-v0.4.6`、`macos12-v0.4.9`、`macos12-v0.4.10`、`macos12-v0.4.11`

## 根因（三个问题叠加）

1. **URL 不自带词典身份**：`sound://` 后面第一段会被 URL 解析成 authority，但它其实是 MDD 资源目录的第一段
   （LDOCE6EC 的 `sound://hwd/bre/2/brelasdegood.mp3` → MDD key `\hwd\bre\2\brelasdegood.mp3`）。
   协议处理器只能靠 `referrer` 或注入的 `x-dictol-dictionary-id` 请求头反推 dictionary ID，上下文缺失时直接 400。
   聚合模式早在 `concatenated-entry.ts` 里把 ID 写进了 authority，单词典模式（`processEntryContent`）只重写了
   `file://` 与 `entry://`，漏掉了音源链接。
2. **媒体管线不能直接吃自定义 scheme**：`new Audio()` / 媒体元素以 `sound://` 作为 src 时，Chromium 的媒体加载
   走非常规路径，实测点击后词条区域整块白屏（同一套注入资源的右键菜单仍正常，说明注入脚本是活的、
   `preventDefault` 已执行，不是导航导致的白屏）。
3. **点击兜底依赖注入脚本**：原实现放在 `resources/entry-base.js` 里，靠 document 捕获阶段给 target 装一次性
   listener，链路太绕，出问题后没有可观测信号。

## 改动

- `src/main/dictionary-entry-url.ts`
  - 新增 `rewriteNativeDictionaryResourceUrl()`：把 `sound://`、`snd://`、`audio://` 归一化为
    `sound://dictionary-<id>.dictol/<encoded payload>`（幂等，已带 ID 的原样返回）。
  - 按 GoldenDict-ng / 词悦 的思路把 payload 当作**不透明资源路径**：不进 authority，也不走 URL 解析，
    而是先 `decodeURIComponent` 一次再逐段 `encodeURIComponent` 塞进 path。这样 `:`、`@`、`#`、`?`、
    大小写、空格与非 ASCII 字符都由构造保证不被 URL 解析改写（`sound://a:b.mp3` → `.../a%3Ab.mp3`、
    `sound://a#b.mp3` → `.../a%23b.mp3`），不再需要针对 `username`/`port`/fragment 逐项特判。
  - 新增 `encodeNativeDictionaryAudioResourcePath()`：供聚合模式（尤其 web 目标）复用同一套编码。
  - `parseDictionaryIdFromReferrer` 泛化为 `parseDictionaryIdFromEntryDocument`，同时支持 referrer 与 initiatorOrigin。
- `src/main/html-rewritter.ts`：单词典重写管线对 `a/area` 的 `href`、以及 `audio/source/video` 的 `src` 应用上述改写。
- `src/main/concatenated-entry.ts`：`<audio src="sound://…">` 与 `a href` 共用同一归一化函数，web 目标产出
  `/api/dict/<id>/<encoded payload>`，不再用 `new URL(href)` 取路径。
- `src/preload/dictionary-audio.ts`（新增）：音源播放统一放到 preload——一定先于页面脚本运行，且不依赖注入脚本。
  window 冒泡阶段拦点击（词典自己的 handler 若已 `preventDefault` 则不重复播放），先 `preventDefault` 保证不导航，
  然后 `fetch` 音源 → `blob` → 媒体元素播放（媒体加载器不接触自定义 scheme）；失败时页面内提示状态码/原因。
- `src/preload/dictionary.ts`：注册上述模块。
- `resources/entry-base.js`：删除原音源处理，避免两处重复。
- `src/main/resource-protocol-handlers.ts`：补 `initiatorOrigin` 作为词典上下文来源（Electron 推荐用它替代可被
  页面控制的 referrer）；上下文确实缺失时输出 `[DictionaryResource] missing dictionary context` 告警。
- `src/main/controller/dictionary-view.ts`：补 `render-process-gone` 日志，渲染进程崩溃不再只是「页面白屏」。
- `tests/main/entry-audio-url-rewrite.test.cjs`（新增）：覆盖改写、幂等、大小写保真、非法路径、`src`/`href` 管线。
- 版本号升至 `0.4.6`，便于 CI 产出独立的 `macos12-v0.4.6` 安装包。

## 验证

- GitHub Actions `build-macos12.yml`（run 49452213377，commit `1c91ee1`）构建成功，产物发布到 `macos12-v0.4.6`。
- macOS 12 真机（Intel MacBook Air 2015）：LDOCE6EC 等带 MDD 音频的词典点击发音**正常出声**，且不再白屏；
  主进程日志无 `render-process-gone`、无上下文缺失告警。
- 0.4.9 诊断构建（`diag/dictol-entry-audio`，`4c8f55f`，先试 `dictol-entry://` 直连 + `stream: true`，
  失败回退 `fetch`→`blob`）：真机点击 LDOCE6EC 喇叭有声，主进程日志无异常。
- 0.4.10（本次 C 化归一化，分支 `fix/dict-audio-c-normalization`，commit `079541e`）：`build-macos12.yml`
  （run 49747196852）构建成功，产物发布到 `macos12-v0.4.10`（`dictol-0.4.10-x64.dmg`）。
- 0.4.10 macOS 12 真机验证：LDOCE6EC 发声正常；边界测试词典 `GoldenDict/sound-dictionary/sound-test`
  （`colon:name.mp3`、`at@name.mp3`、`hash#name.mp3`、`question?name.mp3`、`space name.mp3`、
  `percent%name.mp3`、`Upper@Case:Name#1.mp3`、`中文#名字:测试@音频.mp3`、`nested/folder@name.mp3`，
  以及它们的百分号编码写法）全部正常发声，主进程日志（`c.txt`）无 `[DictionaryResource]` 告警、
  无 `render-process-gone` 或 HTTP 错误。
  对照：0.4.9（半 C 实现）在这批用例上分别出现 `[DictionaryResource] missing dictionary context`、
  渲染进程崩溃（exitCode 5）和 `fetch` 解析 `sound://` 失败。
- 0.4.11（回收 diag 直连，纯 `fetch` → `blob`，commit `8a6c141`）：`build-macos12.yml`（run 49759157874）
  构建成功，产物发布到 `macos12-v0.4.11`（`dictol-0.4.11-x64.dmg`，sha256 `204a9043…313b31c`），待真机验证。

## 白屏原因（已用诊断构建确认）

在 `1c91ee1` 上做了一次只回退播放路径（改回媒体元素直接吃 `sound://`）、保留其余修复与日志的临时诊断构建
（`diag/audio-direct-source`，临时 tag `macos12-v0.4.7`，测完已删除）。macOS 12 真机点击发音后复现白屏，日志为：

```
[DictionaryView] renderer process gone { reason: 'crashed', exitCode: 5, url: 'dictol-entry://dictionary-4.dictol/_dictol-lookup?term=China' }
```

多部词典（id 4/9/16/19/22 等）都能复现。结论：白屏是**媒体元素加载自定义 scheme 导致渲染进程崩溃**，
不是导航到媒体文档；`fetch` → `blob` 这一层是必需的，不能简化回直接播放。
另外 0.4.5（改动前版本）同样白屏，说明该崩溃早于本次改动，且单词典模式所有带 `sound://` 的词典都受影响。

## 崩溃根因（后续定位：Electron 43.9.2 补丁回归）

在 macOS 12 真机上做了一组对照：

- 上游 v0.3.8（Electron 43.7.11、**未签名**、`com.dictol.app`）：`sound://` 直接播放正常，LDOCE6EC、Duden（资源名首段大写）都有声。
- 0.4.8 诊断构建（当前分支代码 + Electron 锁 43.7.11 + **ad-hoc 签名** + `Dictol` bundle id + 直接加载 `sound://`）：同样正常出声。
- macos-12 分支 0.4.5/0.4.6（Electron 43.9.2、ad-hoc 签名）：白屏崩溃。

签名方式与 bundle id 被排除，回归点在 **Electron 43.7.11 → 43.9.2** 的媒体管线（同一份代码、同一系统，只换 Electron 补丁版本）。
上游 main 用 Electron 44 播放正常，因此该回归只影响 macOS 12 个人分支这条 Electron 43 线。
分支上的 `fetch` → `blob` 播放方案仍保留（不依赖特定 Electron 补丁版本，已验证可用）。

## 播放路径收尾（0.4.11）

- 0.4.9/0.4.10 的 `toEntryAudioUrl` 直连 `dictol-entry://`（配 `stream: true`）是 `4c8f55f` 的诊断性尝试，
  真机无法从日志区分直连成功还是回退成功；且未改写的动态 `sound://` 链接会原样喂给 `audio.src`，
  在 Electron 43.9.2 上仍有触发渲染进程崩溃的风险。
- 0.4.11 回收为纯 `fetch` → `blob` 播放（与 `1c91ee1` 一致），并移除 `dictol-entry` 的 `stream: true` 权限。

## 剩余事项

- 未跑单测：本机无 Node/Electron 运行时，`tests/main/entry-audio-url-rewrite.test.cjs` 未执行。
- `<audio src="sound://…">` 这类**不经过点击**的用法仍会让媒体加载器吃自定义 scheme（改写后依旧如此，不是本次引入的
  回归）。若遇到这类词典，需要在 preload 里把 `audio[src]` 预取成 blob。
