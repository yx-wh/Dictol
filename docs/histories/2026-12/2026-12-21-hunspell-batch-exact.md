# Hunspell 候选上限提高与全替换优先排序

关联执行计划：[2026-12-13-macos-12-personal-build](../../exec-plans/active/2026-12-13-macos-12-personal-build.md)

## 结果与改动

- `src/shared/hunspell.ts`：`MAX_HUNSPELL_FORMS` 由 16 提高到 64，让常见多字中文词的逐字组合候选不再在 16 个处被截断。
- `src/main/hunspell-engine.ts`：`getCharVariantForms` 改为按替换字数**从多到少**排序，优先给出全简体/全繁体这类词典实际立目的写法；同代价按字典序，整词 `st:` 结果仍在 `preferred` 最前。
  - 真实 `zh_CN.dic` 实测：`发达国家` 23 个候选，`發達國家` 从升序第 18 位升到第 6 位；`买办资产阶级`、`解铃还须系铃人`、`经济技术开发区` 都有 64 个候选，升序时正确繁体写法被 64 上限截掉，降序后分别排第 2、2、5 位。
- 批量 DIDX 查询：主线已独立引入 `exactBatch`（`e5af353`）并重构了查词层（`e5c1d53`、`cd72f1c`），本分支 rebase 到最新 main 后复用主线实现，不再单独维护 `exactMany`。
- 测试：`tests/main/hunspell-engine.test.cjs` 新增 `发达国家` 的 23 个候选与全替换优先顺序断言；`tests/main/hunspell-lookup.test.cjs` 的短语用例适配主线的 `navigationMatches`。

## 验证与剩余事项

- `node --test tests/main/hunspell-engine.test.cjs tests/main/hunspell-lookup.test.cjs tests/build/build-pipeline.test.mjs`：45/45 通过。
- `npm run typecheck` 与改动文件 ESLint 通过。
- 64 个候选在词典组较大时仍会乘以词典数量；主线 `exactBatch` 已把整批查询合并到一次 NAPI 调用，延迟可控。
