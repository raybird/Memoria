# Issue 47 - 更新 memoria-memory-sync 技能參考文件裡過時的測試與 CI 說明 (Small)

## 概述

`skills/memoria-memory-sync/references/REFERENCE.md` 是 repo 內技能入口 `skills/memoria-memory-sync/SKILL.md` 指向的詳細參考（SKILL.md 第 234 行），並隨 npm 套件發佈（`package.json` 的 `files` 含 `skills/memoria-memory-sync/`）。它的測試與 CI 說明停在很早的版本，2026-12-04 實查：

- `## CI Parity Checklist`（第 49 行起）只列 7 步，最後兩步是 `test-smoke.sh` 與 `test-mcp-e2e.sh`；實際 CI 的 static job 有 `pnpm run test:unit`、`pnpm run release:docs-check`，E2E 分 5 組共 32 支腳本（見根目錄 `AGENTS.md`「CI Parity Checklist」）。
- `## Single-Test Focus`（第 61 行起）寫「This repository currently has two explicit test scripts」與「No Jest/Vitest/Pytest suite is configured」；實際有 36 支 `scripts/test-*.sh`，issue-45 起另有 `tests/**/*.test.ts`（`node:test`，`pnpm run test:unit`）。

這是 [issue-45](../issue-45/README.md) 審查（review-164b275 N-3）發現的既有問題，記在 issue-45 的 TBD-7；不是 issue-45 造成，因為這個檔案會隨套件發佈，使用者決定另開本 issue 處理。

2026-12-08 盤點同檔還有其他過時處（TBD-2，使用者決定一起改）：
- 第 41 行 recall 的 `mode` 只列 `keyword|tree|hybrid`，沒有 `vector`。
- `## Data Model Notes` 只列 7 張表，`src/core/db/schema.ts` 實際建立 28 張（另有 `git_*`、`wiki_*`、`memory_utility`、`memory_attributes` 等）。同節說寫入一律 `INSERT OR REPLACE`，但 `sessions` 自 issue-6 起改用 `ON CONFLICT(id) DO UPDATE`。
- `## Optional MCP/libSQL Integration Pattern` 寫成「使用者要求時才演進」的未來計畫，但語意召回（`skills/memoria-vector`，`recall --mode vector`）早已上線；增強流程也沒提 `MEMORIA_VECTOR_ENABLE`。

這份檔案會進 npm 套件，但套件裡沒有 `AGENTS.md` 與 `scripts/`，所以指向開發文件時要用 GitHub 上的網址，不能用 repo 內的相對路徑（TBD-1）。

不做：
- 不改部署到各 host 的 `skills/memoria-memory-sync/deployed/` 兩個檔案（setup 部署的是它們，不是本檔）。
- 不改任何程式、CLI 行為或測試腳本。
- 不改 `## Complementary Strategy` 裡 MCP bridge 的契約說明（payload、request bundle、`MEMORIA_MCP_*` 環境變數），只補語意召回的那一段。

## 現況

**現行 review**: review-0aa8119.md

## 涉及檔案
- `skills/memoria-memory-sync/references/REFERENCE.md` - `## CI Parity Checklist` 與 `## Single-Test Focus` 收成指向 GitHub 上 `AGENTS.md` 的說明；修正 recall 模式、`## Data Model Notes`、`## Optional MCP/libSQL Integration Pattern` 與增強流程的過時處

## 驗收條件

1. **AC-1**：測試與 CI 不再在本檔維持清單，改為指向原始碼 repo 的 `AGENTS.md`「CI Parity Checklist」，網址是 GitHub 上的絕對網址，安裝後的副本也點得到；不再出現「two explicit test scripts」「No Jest/Vitest/Pytest suite is configured」這類敘述 — 檢查方式：`grep -nE "two explicit test scripts|No Jest|bash scripts/test-" skills/memoria-memory-sync/references/REFERENCE.md` 無結果；`grep -n "github.com/raybird/Memoria/blob/main/AGENTS.md"` 有結果；從打包後的套件內容（`npm pack --dry-run` 的檔案清單）確認本檔在套件內、`AGENTS.md` 不在，所以只能用網址
2. **AC-2**：同一處用一兩句說明兩種測試的分工：新的純函式與模組測試寫成 `tests/**/*.test.ts`（`pnpm run test:unit`），跨程序、打包、安裝與非侵入契約在 `scripts/test-*.sh` — 檢查方式：人工閱讀該段，對照 `AGENTS.md` 的單測指引
3. **AC-3**：盤點到的其他過時處都已修正，且每一句都與程式現況相符：recall 模式含 `vector`（需要 `LIBSQL_URL` 與 `skills/memoria-vector`，否則退回字面）；`## Data Model Notes` 不再列舉表名，改指向 `src/core/db/schema.ts` 並寫明 `sessions` 用 `ON CONFLICT(id) DO UPDATE` 的原因（issue-6），其餘沿用 `INSERT OR REPLACE`；`## Optional MCP/libSQL Integration Pattern` 改寫成現況（語意召回已由 `skills/memoria-vector` 提供、fail-open、本機 SQLite 仍是真相來源）；增強流程補 `MEMORIA_VECTOR_ENABLE=1` 會在同步後 embed payload — 檢查方式：`grep -n "keyword|tree|hybrid|vector\|MEMORIA_VECTOR_ENABLE\|schema.ts" ` 各有結果，逐句對照 `src/core/db/schema.ts`、`src/core/db/session.ts`、`skills/memoria-memory-sync/scripts/run-sync-with-enhancement.sh`

- **核准日期**: 2026-12-08
- **核准 commit**: 待提交
- **核准來源**: 2026-12-04 使用者對 issue-45 review-164b275 N-3 選「另開 issue 追蹤」，決定開本 issue
- **核准來源**: 2026-12-08 使用者選「全部核准並提交到 main（建議）」，核准 AC-1～AC-3

**風險**: Low — 只改一份參考文件，依一般相依順序實作與驗證。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | CI 與單測清單要在本檔維持一份副本，還是改成指向 `AGENTS.md`（單一真相來源，之後新增腳本不必再改本檔）；本檔隨 npm 套件發佈而套件不含 `AGENTS.md`，相對路徑在安裝後會懸空 | 已解決（2026-12-08 使用者選「指向 GitHub 上的 AGENTS.md（建議）」）：兩節收成一段，以 GitHub 絕對網址指向 `AGENTS.md`「CI Parity Checklist」，另用一兩句說明兩種測試的分工。代價是離線閱讀安裝副本時看不到清單 | AC-1、AC-2 |
| TBD-2 | 同檔其他過時處要不要一起改（盤點結果見概述） | 已解決（2026-12-08 使用者選「一起改（建議）」）：範圍仍只有這一個檔案，新增 AC-3 | 範圍、AC-3 |
| TBD-3 | AC-1～AC-3 待核准 | 已解決（2026-12-08 全部核准） | AC-1～AC-3 |
| TBD-4 | [review-3f7ce31.md](./review-3f7ce31.md) 退回：MUST FIX 1（`MEMORIA_VECTOR_ENABLE` 沒寫出需要 `LIBSQL_URL`）、SHOULD FIX 2（`events` 也不可改回 `REPLACE`）、SHOULD FIX 3（漏列 `INSERT OR IGNORE`）、NICE TO HAVE 4～6 | 已解決（2026-12-08）：MUST FIX 與 SHOULD FIX 都違反 AC-3「每一句都與程式現況相符」，依退回修正；NICE 4（helper 隨套件發佈、`setup --vector` 裝依賴與模型）同屬說法不準，一併修正；NICE 5 依 TBD-1 同樣的理由（安裝副本看不到 repo 檔案）補 GitHub 網址，仍指向 `schema.ts`；NICE 6 證據行號已更正 | 不改驗收；修正後增量覆審 |
| TBD-5 | [review-c59a138.md](./review-c59a138.md) 的建議 N-7：增強流程第 4 步寫「the MCP ingest」，同段第 3 步稱「enhancement command」，設了 `MEMORIA_MCP_ENHANCE_CMD` 時跑的是自訂命令 | 已解決（2026-12-08 使用者選「修正（建議）」）：改成「after step 3 (the custom enhancement command or the built-in MCP ingest)」與「a failed step 3」 | 不改驗收；修正後增量覆審 |

## 實作與驗證步驟
1. ✅ **AC-1、AC-2：測試與 CI 兩節收成指向 GitHub 上 `AGENTS.md` 的一段** — 產出：`REFERENCE.md`；完成判準：AC-1 的 grep 符合、`npm pack --dry-run` 確認檔案位置、人工比對分工說明與 `AGENTS.md`
   - 證據（2026-12-08）：`## CI Parity Checklist` 與 `## Single-Test Focus` 合併成 `## Tests and CI`（全 repo 沒有連到舊錨點的連結）。AC-1 否定 grep 無結果，肯定 grep 命中第 52 行；網址與 `package.json` 的 `repository`（github.com/raybird/Memoria）一致。`npm pack --dry-run` 的檔案清單含 `references/REFERENCE.md`，不含 `AGENTS.md` 與 `scripts/`。
   - 分工兩句對照 `AGENTS.md` 第 121 行起的單測指引：`tests/**/*.test.ts` 用 `node:test`、`pnpm run test:unit` 執行，放新的純函式與模組測試；`scripts/test-*.sh` 放跨程序、CLI bundle、安裝與非侵入契約。
2. ✅ **AC-3：修正其他過時處** — 產出：`REFERENCE.md`；相依：無；完成判準：AC-3 的 grep 各有結果，每一句改寫都附對照的程式位置，記在本步驟證據
   - 證據（2026-12-08，依 review-3f7ce31 修正後重跑）：AC-3 的 grep 命中第 41、63、64、138 行（N-7 修正只改第 139～142 行，命中行不變）。逐句對照：
     - recall 模式：`vector` 退回字面時的 `route_mode` 取自 `src/core/memoria.ts:754`（`vector_timeout`／`vector_unavailable`）；helper 本身隨套件發佈，`memoria setup --vector` 安裝它的依賴與模型（`skills/memoria-vector/deps.mjs` 開頭註解，issue-25）。
     - Data Model Notes：表由 `src/core/db/schema.ts` 的 `initDatabase()` 建立與升級；原始碼不在 npm 套件內，所以附 GitHub 網址（回 200）。寫入方式實查是三種混用：`INSERT OR REPLACE` 在 9 個檔、`ON CONFLICT ... DO UPDATE` 在 7 個檔、`INSERT OR IGNORE` 在 4 個檔（`git-scan.ts`、`git-promote.ts`、`memory-note.ts`、`schema.ts`），所以沒有照 AC-3 原文寫「其餘沿用 `INSERT OR REPLACE`」，改成「保留各語句原本的寫法」。並寫明 `sessions` 與 `events` 都不可改回 `REPLACE`：issue-6 兩者一起改成 upsert（`src/core/db/session.ts` 第 16 行起的註解與第 43 行的 `upsertEvent`），兩張表都有 `AFTER DELETE` trigger。
     - MCP/libSQL 一節：改寫成現況，語意召回由 `skills/memoria-vector` 提供、fail-open、本機 SQLite 仍是真相來源，細節指向 `skills/memoria-vector/README.md`（同在 npm 套件內）。
     - 增強流程第 4 步：`MEMORIA_VECTOR_ENABLE=1` 時以 `vector-ingest.mjs` embed 同一份 payload，失敗只記錄、繼續（`run-sync-with-enhancement.sh` 第 88～95 行）。這段在第 50 行 `if [ -n "$LIBSQL_URL" ]` 之內、MCP ingest 之後；預設 `MEMORIA_MCP_STRICT=1` 時 MCP ingest 失敗會先 `exit 1`（第 65～67、76～78 行），文件已寫明這兩個前提。
   - 不在範圍：`## Complementary Strategy` 的 MCP bridge 契約維持原樣。
3. ✅ **收尾驗證** — 相依：步驟 1、2；完成判準：`pnpm run release:docs-check` 通過；`bash scripts/test-npm-install.sh` 通過（套件內容沒有因此改變）
   - 證據（2026-12-08）：`release:docs-check` 通過（v1.41.2）；`test-npm-install.sh` exit 0（`[npm-install] ok`）。只改一份 Markdown，沒有程式變更，不跑其他測試。

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-04 | 建立：issue-45 TBD-7 決定另開本 issue；待確認 TBD-1～2 並核准 AC-1、AC-2 |
| 2026-12-08 | TBD-1、TBD-2 定案：測試與 CI 改指向 GitHub 上的 `AGENTS.md`，範圍擴及同檔其他過時處，新增 AC-3 |
| 2026-12-08 | AC-1～AC-3 核准，狀態改為開發中 |
| 2026-12-08 | 步驟 1～3 完成，待獨立審查 |
| 2026-12-08 | 獨立審查 review-3f7ce31.md：RETURN TO execute-task（MUST FIX 1、SHOULD FIX 2）；全部發現依 TBD-4 修正，待增量覆審 |
| 2026-12-08 | 增量覆審 review-c59a138.md：PASS（建議 N-7 待決定） |
| 2026-12-08 | N-7 照建議修正（TBD-5），待增量覆審 |
| 2026-12-08 | 增量覆審 review-0aa8119.md：PASS，沒有建議；狀態改為已完成，待合併 |

---
**建立日期**: 2026-12-04  
**分級**: Small  
**風險**: Low\
**狀態**: 已完成
