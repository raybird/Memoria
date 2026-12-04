# Issue 45 - 建立 `node:test` + `tsx` TypeScript 測試入口（漸進轉型）

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

目前本 repo 沒有單元／整合測試框架，36 支 `scripts/test-*.sh` 與 7 支 `scripts/*-driver.mts` 維護（2026-12-04 實查合計 9,375 行，單檔最大 `test-vector-recall.sh` 達 66 KB）。這種做法在黑箱端到端契約上有效，但對純函式、邊界條件與新模組而言，Bash 測試除錯慢、跨平台脆弱且維護成本持續上升。

`package.json` 已具備 `tsx`（`^4.20.4`），CI 與維護者本機皆運行 Node 22（內建 `node:test` 與 `node:assert/strict`），可在**不新增任何套件或測試框架依賴**的前提下，建立原生 TypeScript 測試入口，供後續新功能與 bug 修正優先採用。

本 issue 的最小範圍：
- 建立 `package.json` 的 TypeScript 測試命令（以 `node --import tsx --test` 執行），納入 `tsc --noEmit` 型別檢查。
- 納入 1 組低風險示範測試（以既有 `src/core/utils.ts` 純函式或遷移 `scripts/pure-fn-driver.mts` 為候選，見待確認事項 TBD-2），並接入 `.github/workflows/ci.yml`。
- 同步更新 `AGENTS.md` 與 `docs/agents/project.md` 的測試指引，明確區分「新測試走 `node:test`」與「既有端到端／非侵入契約留在 `scripts/test-*.sh`」。

不做：
- 不重寫既有的 `scripts/test-*.sh`（除若確認要遷移的單一純函式入口外，其餘腳本維持原樣全綠）。
- 不引入 Jest、Vitest 等第三方測試框架（遵守 `docs/agents/project.md` 零新增工具依賴 gate）。
- 不改動任何 CLI 行為、SQLite schema 或 runtime 產物（`dist/cli.mjs`）。

## 現況

**現行 review**: review-5612bc4.md

## 快速導覽

### 當前流程
新增任何邏輯或純函式測試 → 撰寫或擴充 `scripts/test-*.sh`（或包一層 `.sh` 呼叫 `tsx scripts/*-driver.mts`）→ 手動掛入 `.github/workflows/ci.yml` 與 `AGENTS.md` 清單。

### 調整後流程
新功能／純函式／模組測試 → 直接在統一測試目錄撰寫 `*.test.ts`（使用 `node:test` + `node:assert/strict`）→ 執行 `pnpm run test:unit` 一次跑完，CI 自動發現並執行；大型跨進程／CLI 打包／非侵入契約測試維持在 `scripts/test-*.sh`。

## 關鍵差異

| 項目 | 變更前 | 變更後 |
| --- | --- | --- |
| 單元／模組測試寫法 | 無統一框架，需寫 Bash 腳本或自寫 `*-driver.mts` 搭配包裝 `.sh` | 使用 Node 內建 `node:test` + `tsx` 撰寫 `*.test.ts` |
| 新增依賴 | 無 | 無（沿用 Node 22 內建與既有 `tsx`） |
| 測試執行與發現 | 逐支在 CI `case` 手動列舉腳本名 | `pnpm run test:unit` 自動執行所有 `*.test.ts` |
| 既有 `scripts/test-*.sh` | 36 支全部在 CI 執行（5 個 E2E 組 32 支、npm-install 3 支、release 1 支） | 保留運作，不強迫一次性改寫 |

## 涉及檔案

```text
package.json                        # 可改：新增 test:unit script（不加新套件）
tsconfig.json                       # 可改：依 TBD-1 決定是否納入 tests/**/*.ts 型別檢查
tests/                              # 新增（依 TBD-1）：TypeScript 測試目錄與首支 *.test.ts
.github/workflows/ci.yml            # 可改：串入 pnpm run test:unit
AGENTS.md                           # 常青文件：更新測試指令與新測試寫法指引
docs/agents/project.md              # 常青文件：更新測試策略說明
src/                                # 不可觸及：本 issue 不改動任何產品程式碼
scripts/test-*.sh                   # 不可觸及（除 TBD-2 若核准轉遷 pure-fn 外）
```

## Gherkin 驗收劇本

```gherkin
Feature: 以 Node 內建 node:test 與 tsx 執行 TypeScript 測試

  @SCN-001
  Scenario: 單一命令執行 TypeScript 測試並零新增依賴
    Given 本 repo 未新增任何 runtime 或 dev 測試框架套件
    When 執行 pnpm run test:unit
    Then 命令以 0 結束並回報所有 *.test.ts 案例通過
    And 執行 pnpm run check 時測試檔一併通過 TypeScript 型別檢查

  @SCN-002
  Scenario: 測試失敗時清楚回報失敗案例並以非零結束
    Given 一支 *.test.ts 內含故意失敗的斷言
    When 執行 pnpm run test:unit
    Then 命令以非 0 結束
    And 輸出明確指出失敗的測試名稱與斷言差異

  @SCN-003
  Scenario: CI 納入 TypeScript 測試且不影響既有腳本與打包產物
    Given .github/workflows/ci.yml 已加入 TypeScript 測試步驟
    When 執行靜態檢查、pnpm run build、pnpm run test:unit 與既有 smoke/pure-functions 測試
    Then 所有檢查皆以 0 結束
    And dist/cli.mjs 不包含任何測試檔案內容
```

## Gherkin 核准紀錄
- **核准 commit**: `ce70c485913987c0fe5d0d8c8b78bfe0c7c7ac56`
- **核准來源**: 2026-12-04 使用者看過 SCN-001～003 的清單後選「全部核准（建議）」，涵蓋 SCN-001、SCN-002、SCN-003。

全部 Scenario 於 2026-12-04 核准

## 重構步驟概要
1. ✅ **步驟 1：確認 TBD-1～3 並核准驗收劇本** — 2026-12-04 完成
2. ✅ **步驟 2：建立測試入口、型別檢查與首支示範 `*.test.ts`** — 2026-12-04 完成（對應 SCN-001、SCN-002）
3. ✅ **步驟 3：接入 CI 與更新常青文件並跑回歸驗證** — 2026-12-04 完成（對應 SCN-003）

## 風險與首要驗證

**風險**: Low — 不更動任何產品程式碼與既有 36 支端到端測試腳本，僅新增開發／CI 測試入口；依一般相依順序實作與驗證即可。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
| --- | --- | --- | --- |
| TBD-1 | 測試檔放置位置：`tests/**/*.test.ts`（建議，與 `src/` 隔離，另於 `tsconfig.json` 或 `tsconfig.test.json` 納入型別檢查）或 `src/**/*.test.ts` | 已解決（2026-12-04 使用者選「tests/＋原 tsconfig」）：測試放 `tests/**/*.test.ts`，直接加進 `tsconfig.json` 的 include，`pnpm run check` 照舊只跑一次 tsc，不另建 tsconfig.test.json；代價是 `src/` 的型別檢查範圍多了測試檔，打包不受影響（esbuild 只從 `src/cli.ts` 進入） | 影響 `SCN-001` 與 `tsconfig.json` 設定 |
| TBD-2 | 首支示範測試來源：新增獨立示範測試檔（建議，零動既有腳本）或將 `scripts/pure-fn-driver.mts`（22.9 KB）直接轉遷為 `tests/pure-functions.test.ts` 並保留舊入口相容 | 已解決（2026-12-04 使用者選「新增獨立測試」）：新增一支獨立的 `*.test.ts`，對象是 `pure-fn-driver.mts` 還沒測到的 `src/core` 純函式，既有腳本不動；代價是 pure-fn-driver 暫時仍留在 Bash 入口 | 影響 `SCN-001`、`SCN-003` 與 `scripts/test-pure-functions.sh` 是否異動 |
| TBD-3 | CI 執行位置：掛在 `.github/workflows/ci.yml` 的 `static` job（建議，免額外 runner 啟動秒數）或 `test` matrix 新增 `unit` group | 已解決（2026-12-04 使用者選「static job」）：在 `static` job（Node 22）的 build 之後加一個 `pnpm run test:unit` 步驟，不新增 job；代價是 static job 的時間多了單元測試的執行時間 | 影響 `SCN-003` 與 CI 執行結構 |
| TBD-4 | review-164b275 S-1：`docs/HANDOVER.md` §8 仍寫測試無框架、DoD 沒有 test:unit，與 AGENTS.md 矛盾 | 已解決（2026-12-04 使用者選「修正」）：§8 的測試說明改成 `tests/**/*.test.ts` 走 `pnpm run test:unit`、端到端契約仍是腳本，DoD 補 `pnpm run test:unit` | SCN-003 |
| TBD-5 | review-164b275 S-2：實作計畫寫 CHANGELOG 不記，引用的前例（test-pure-functions 沒記）與事實相反，1.23.0 有記 | 已解決（2026-12-04 使用者選「A 補 CHANGELOG」）：`CHANGELOG.md` 的 `[Unreleased]` 加一行 Changed，計畫改成已記於 Unreleased | SCN-003 |
| TBD-6 | review-164b275 NICE TO HAVE：N-1 沒有測試檔時 test:unit 無聲通過、N-2 Repository Layout 沒列 `tests/`、N-4 計畫說要實測萬用字元但證據沒列 | 已解決（2026-12-04 使用者三項都選修正）：AGENTS.md 註明檔名必須是 `*.test.ts`、找不到測試檔仍 exit 0，Layout 補 `tests/`，萬用字元與空目錄的實測補進步驟 2 證據；N-1 不加 CI 最低測試數檢查 | SCN-001、SCN-003 |
| TBD-7 | review-164b275 N-3：`skills/memoria-memory-sync/references/REFERENCE.md` 第 55～68 行的測試說明本來就過時（只有兩支腳本、沒有測試框架），且這個檔案隨 npm 套件發佈 | 不影響本次交付（2026-12-04）：追蹤：[issue-47](../issue-47/README.md)，使用者決定另開 issue，已建立並回連本項；本 issue 不動這個檔案 | 無 |
| TBD-8 | review-5612bc4 NICE TO HAVE：AGENTS.md Repository Layout 新增的 `tests/` 那行夾在 `src/` 各項中間 | 不影響本次交付（2026-12-04 使用者選「不修」）：追蹤：無。內容正確，只是條列順序，改了要再做一輪增量覆審，代價大於好處 | 無 |

## Timeline

| 日期 | 異動 |
| --- | --- |
| 2026-12-04 | 依 Memoria 技術評估建議 1 建立 issue 草案與初始計畫，待確認 TBD-1～3 並核准 SCN-001～003 |
| 2026-12-04 | 盤點核對：測試腳本數更正為 36 支；node:test 屬 Node 內建，不違反 project.md 不新增測試框架的 gate；--test 的路徑萬用字元要 Node 21 起才支援，test:unit 不能掛進 node18-smoke（細節見實作計畫） |
| 2026-12-04 | TBD-1～3 依建議定案：tests/ 加進原 tsconfig、新增獨立示範測試、掛在 static job |
| 2026-12-04 | SCN-001～003 核准，待實作 |
| 2026-12-04 | 實作完成（分支 `issue-45-node-test`），證據見實作計畫各步驟，送獨立審查 |
| 2026-12-04 | 獨立審查 review-164b275：PASS，SHOULD FIX 2 項（S-2 需決策）、NICE TO HAVE 4 項待使用者決定 |
| 2026-12-04 | 使用者對 review-164b275 的建議：S-1、S-2（做法 A）、N-1、N-2、N-4 修正，N-3 另開 issue（結論記在 TBD-4～7）；修正後送增量覆審 |
| 2026-12-04 | 增量覆審 review-5612bc4：PASS，NICE TO HAVE 1 項待使用者決定 |
| 2026-12-04 | 使用者對 review-5612bc4 的建議選不修（TBD-8）；TBD-7 改由 issue-47 追蹤；標記已完成，待合併 |

---
**建立日期**: 2026-12-04  
**分級**: Medium  
**風險**: Low\
**狀態**: 已完成
