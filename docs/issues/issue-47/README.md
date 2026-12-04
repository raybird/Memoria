# Issue 47 - 更新 memoria-memory-sync 技能參考文件裡過時的測試與 CI 說明 (Small)

## 概述

`skills/memoria-memory-sync/references/REFERENCE.md` 是 repo 內技能入口 `skills/memoria-memory-sync/SKILL.md` 指向的詳細參考（SKILL.md 第 234 行），並隨 npm 套件發佈（`package.json` 的 `files` 含 `skills/memoria-memory-sync/`）。它的測試與 CI 說明停在很早的版本，2026-12-04 實查：

- `## CI Parity Checklist`（第 49 行起）只列 7 步，最後兩步是 `test-smoke.sh` 與 `test-mcp-e2e.sh`；實際 CI 的 static job 有 `pnpm run test:unit`、`pnpm run release:docs-check`，E2E 分 5 組共 32 支腳本（見根目錄 `AGENTS.md`「CI Parity Checklist」）。
- `## Single-Test Focus`（第 61 行起）寫「This repository currently has two explicit test scripts」與「No Jest/Vitest/Pytest suite is configured」；實際有 36 支 `scripts/test-*.sh`，issue-45 起另有 `tests/**/*.test.ts`（`node:test`，`pnpm run test:unit`）。

這是 [issue-45](../issue-45/README.md) 審查（review-164b275 N-3）發現的既有問題，記在 issue-45 的 TBD-7；不是 issue-45 造成，因為這個檔案會隨套件發佈，使用者決定另開本 issue 處理。

不做：
- 不改部署到各 host 的 `skills/memoria-memory-sync/deployed/` 兩個檔案（setup 部署的是它們，不是本檔）。
- 不改任何程式、CLI 行為或測試腳本。

## 涉及檔案
- `skills/memoria-memory-sync/references/REFERENCE.md` - 更新 `## CI Parity Checklist` 與 `## Single-Test Focus` 兩節

## 驗收條件

1. **AC-1**：`REFERENCE.md` 不再出現與現況矛盾的測試與 CI 說明：沒有「two explicit test scripts」「No Jest/Vitest/Pytest suite is configured」這類敘述，CI 步驟與根目錄 `AGENTS.md`「CI Parity Checklist」一致（或改為指向它，依 TBD-1） — 檢查方式：`grep -nE "two explicit test scripts|No Jest" skills/memoria-memory-sync/references/REFERENCE.md` 無結果，並人工比對 CI 段落與 `AGENTS.md`、`.github/workflows/ci.yml`
2. **AC-2**：單測說明寫明兩種測試的分工：新的純函式與模組測試寫成 `tests/**/*.test.ts`（`pnpm run test:unit`），跨程序、打包、安裝與非侵入契約在 `scripts/test-*.sh` — 檢查方式：人工閱讀 `## Single-Test Focus` 一節，對照 `AGENTS.md` 的單測指引

- **核准日期**: 待核准
- **核准來源**: 2026-12-04 使用者對 issue-45 review-164b275 N-3 選「另開 issue 追蹤」，決定開本 issue；驗收條件待核准

**風險**: Low — 只改一份參考文件，依一般相依順序實作與驗證。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | CI 與單測清單要在本檔維持一份副本，還是改成一句指向根目錄 `AGENTS.md`（單一真相來源，之後新增腳本不必再改本檔）。建議指向 | 待確認 | AC-1、AC-2 |
| TBD-2 | 同檔其他過時處要不要一起改，例如第 41 行 recall 的 `mode` 只列 `keyword\|tree\|hybrid`，沒有 `vector`。建議另行盤點，本 issue 只處理測試與 CI 兩節 | 待確認 | 範圍 |
| TBD-3 | AC-1、AC-2 待核准，等 TBD-1 定案後確認寫法 | 待確認 | AC-1、AC-2 |

## 實作與驗證步驟
1. ⏳ **AC-1、AC-2：更新兩節說明** — 驗證方式：AC-1 的 grep 無結果，人工比對兩節與 `AGENTS.md`；`pnpm run release:docs-check` 通過

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-04 | 建立：issue-45 TBD-7 決定另開本 issue；待確認 TBD-1～2 並核准 AC-1、AC-2 |

---
**建立日期**: 2026-12-04  
**分級**: Small  
**風險**: Low\
**狀態**: 待核准
