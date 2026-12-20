# Hunspell 候选上限提高与 DIDX 批量 exact

关联执行计划：[2026-12-13-macos-12-personal-build](../../exec-plans/active/2026-12-13-macos-12-personal-build.md)

## 结果与改动

- `src/shared/hunspell.ts`：`MAX_HUNSPELL_FORMS` 由 16 提高到 64，让常见多字中文词的逐字组合候选不再在 16 个处被截断。
- `native/mdict/src/binding.rs`、`native/mdict/index.d.ts`：`DidxIndex` 新增 `exactMany(queries, limit?, cancelToken?)`，在一次 NAPI 调用中按顺序查询多个候选并保留取消检查（`ExactManyDidxTask`）。
- `src/main/didx-query-service.ts`：`DidxQueryService.exactMany(queries, options)` 按词典并发调用 `index.exactMany`，合并每个候选在各词典的命中；保留对没有 `exactMany` 的旧绑定或测试 mock 的逐条回退。
- `src/main/lookup-dictionary-headwords.ts`：`FORM_BATCH_SIZE` 由 4 调到 32，`lookupBaseForms` 改为每批调用一次 `service.exactMany`，最多查 2 批（64 个候选）。
- 测试：`tests/main/hunspell-lookup.test.cjs` 改为验证 32 个一批、最多 64 个候选；`tests/main/hunspell-engine.test.cjs` 新增超过 16 个 CJK 组合仍全部保留的用例；`tests/native/mdict/binding.test.mjs` 增加 `exactMany` 返回顺序断言。

## 验证与剩余事项

- `node --test tests/main/hunspell-engine.test.cjs tests/main/hunspell-lookup.test.cjs tests/build/build-pipeline.test.mjs`：45/45 通过。
- `npm run typecheck` 与改动文件 ESLint 通过；`native/mdict` 下 `cargo check --features node` 通过（本机为 Linux，实际 macOS 预编译由 CI 完成）。
- 64 个候选在词典组较大时仍会乘以词典数量；如果实测延迟偏高，可优先调整 `FORM_BATCH_SIZE`（如 16/32）或按词典进一步限制。
