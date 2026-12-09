# Issue 49 - `release.sh publish` 等 npm 的上限從 5 分鐘拉長到 15 分鐘 (Small)

## 概述

`release.sh publish` 的最後一步以 `npm view @raybird.chen/memoria@<version> version` 輪詢，等 registry 查得到新版（issue-24）。上限是 `NPM_POLL_ATTEMPTS` × `NPM_POLL_INTERVAL`，預設 30 次 × 10 秒 = 5 分鐘；逾時就以非 0 結束，訊息說明發版其實已成功、tag 不可重用。

2026-12-08 發 v2.0.0 時這個上限不夠：release workflow 的 npm publish 在 14:02:50 成功（日誌寫 `package is being processed`），registry 到 14:10:35 才查得到 2.0.0，前後約 7 分 45 秒。腳本在 5 分鐘時以 `✗ npm does not serve 2.0.0 after 300s.` 結束，exit 1；GitHub Release 與已發布產物的 parity 都已通過，npm 是在背景繼續輪詢才確認的。issue-24 定 5 分鐘時（v1.30.0），registry 只落後幾分鐘。

2026-12-09 使用者選定新上限 15 分鐘（10 秒 × 90 次），約是這次實測的 2 倍。

不做：
- 不改輪詢間隔（維持 10 秒）、查詢方式、檢查順序與逾時訊息。
- 不改 `NPM_POLL_ATTEMPTS`、`NPM_POLL_INTERVAL` 可由環境變數覆寫的行為。
- 不動 `release.yml` 與 `release.sh` 的其他段落。

## 現況

**現行 review**: review-33d9773.md

## 涉及檔案

- `scripts/release.sh` - `NPM_POLL_ATTEMPTS` 預設值，以及開頭守門清單與常數上方的註解
- `RELEASE.md` - publish 守門表的 npm 那一列（`polled up to 5 min`）
- `docs/HANDOVER.md` - §8 Release SOP 的「最多 5 分鐘」
- `CHANGELOG.md` - `[Unreleased]`

## 驗收條件

1. **AC-1**：不設環境變數時，publish 最多輪詢 npm 90 次、每次間隔 10 秒（上限 15 分鐘）；第 31 次以後才查得到的版本（舊上限下會誤報失敗）以 0 結束，90 次都查不到才以非 0 結束，訊息與 issue-24 AC-2 相同。環境變數覆寫照舊 — 檢查方式：沿用 issue-24 的假 `npm`／`gh` harness，只執行 `verify_shipped`，以 `NPM_POLL_INTERVAL=0` 縮短等待、`NPM_POLL_ATTEMPTS` 不設：第 60 次才查得到 → rc 0、輸出 `attempt 60`；一律 E404 → rc 1、npm 被呼叫 90 次；另以 `NPM_POLL_ATTEMPTS=4` 確認覆寫仍生效（呼叫 4 次）
   - 失敗路徑：一律 E404 的情境
2. **AC-2**：說明 npm 輪詢上限的文件都改成 15 分鐘，並記下 v2.0.0 約 7 分 45 秒的實測作為理由：`release.sh` 常數上方的註解與開頭守門清單、`RELEASE.md` 守門表、`docs/HANDOVER.md` §8；`CHANGELOG.md` `[Unreleased]` 記一筆 — 檢查方式：`grep -nE "5 min|5 分鐘|300" scripts/release.sh RELEASE.md docs/HANDOVER.md` 沒有指 npm 輪詢上限的結果；人工閱讀改寫的句子

- **核准日期**: 2026-12-09
- **核准 commit**: 77d7d60
- **核准來源**: 2026-12-08 使用者對「把 npm 輪詢上限從 5 分鐘拉長」的建議回覆「好」，決定開本 issue
- **核准來源**: 2026-12-09 使用者選「15 分鐘（建議）」，上限定為 10 秒 × 90 次
- **核准來源**: 2026-12-09 使用者選「全部核准並提交到 main（建議）」，核准 AC-1、AC-2

**風險**: Low — 只改發版腳本的一個預設值與相關文件，不影響已發布的版本與 workflow；改錯的後果是發版最後一步誤報或多等，可以手動補驗。真正的證據是下一次發版不用人工介入就能跑完。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | AC-1、AC-2 待核准 | 已解決（2026-12-09 全部核准） | AC-1、AC-2 |
| TBD-2 | [review-33d9773.md](./review-33d9773.md) 的 NICE TO HAVE（需決策）：風險說明提到下一次發版是真正的證據，但沒有對應的觀察步驟 | 已解決（2026-12-09 使用者選「不加步驟（建議）」）：不新增觀察步驟、不改等待外部驗收窗；下一次發版時在 `docs/HANDOVER.md` §2 出貨列順手記下 npm 第幾次輪詢查到 | 不改驗收 |

## 實作與驗證步驟

1. ✅ **AC-1：`NPM_POLL_ATTEMPTS` 預設值改為 90** — 產出：`scripts/release.sh`；相依：無；完成判準：AC-1 的三個 harness 情境都符合，並先在改動前取得紅燈（第 60 次才查得到的情境 rc 1、呼叫 30 次）；`bash -n scripts/release.sh` 通過
   - 證據（2026-12-09）：
     - harness 沿用 [issue-24](../issue-24/README.md) 步驟 1 的假 `npm`／`gh`，只改兩處：`run.sh` 多收一個版本參數，改跑 `verify_shipped 2.0.0 v2.0.0`；假 `npm` 的過時 `latest` 改回 `1.9.9`。parity 用本機 `dist/release/memoria-linux-x64-v2.0.0.tar.gz`（v2.0.0 發版時 `release:package` 的產出）。每次以 `env -u NPM_POLL_ATTEMPTS -u NPM_POLL_INTERVAL` 清掉外部設定，再由 `run.sh` 設 `NPM_POLL_INTERVAL=0`；`NPM_POLL_ATTEMPTS` 除覆寫情境外都不設。
     - 紅燈（改動前）：第 60 次才查得到 → `✗ npm does not serve 2.0.0 after 0s.`，rc=1，npm 呼叫 30 次。一律 E404 → rc=1、30 次；`NPM_POLL_ATTEMPTS=4` → rc=1、4 次。
     - 綠燈（改動後，四個情境都先印 `Delivery parity check passed`）：
       - 第 60 次才查得到 → `✓ npm serves 2.0.0 (attempt 60)`、`── Released v2.0.0 ──`，rc=0，呼叫 60 次。
       - 一律 E404 → 訊息與 issue-24 AC-2 相同（workflow 已發布、GitHub Release 與 parity 已通過、`the public tag v2.0.0 must NOT be reused`、`npm view @raybird.chen/memoria@2.0.0 version`），rc=1，呼叫 90 次。
       - `NPM_POLL_ATTEMPTS=4`、一律 E404 → rc=1，呼叫 4 次，覆寫照舊。
       - 第 1 次就查得到 → `attempt 1`，rc=0。
     - 預設上限：清掉兩個變數後 source 腳本，`NPM_POLL_ATTEMPTS × NPM_POLL_INTERVAL` = 90 × 10 = 900 秒，逾時訊息會寫 `after 900s`。
     - `bash -n scripts/release.sh` 通過。CI 不執行 `release.sh`，所以沒有重跑 CI 全套。
     - GitNexus：bash 不在索引內（同 issue-24）；只改常數預設值與註解，沒有動任何函式。
     - 精煉：code-simplify no-op，變更只有一個預設值與註解。
2. ✅ **AC-2：文件改寫** — 產出：`scripts/release.sh` 註解、`RELEASE.md`、`docs/HANDOVER.md`、`CHANGELOG.md`；相依：步驟 1；完成判準：AC-2 的 grep 沒有過時結果；`pnpm run release:docs-check` 通過
   - 證據（2026-12-09）：
     - 改寫處：`release.sh` 開頭守門清單（補 v2.0.0 約 7m45s，issue-49）與常數上方註解（上限 15 分鐘與理由）；`RELEASE.md` 守門表 npm 列改 `polled up to 15 min` 並補理由；`docs/HANDOVER.md` §8 改「最多 15 分鐘」並補理由；`CHANGELOG.md` `[Unreleased]` 新增 `### Changed` 一筆。
     - AC-2 的 grep 命中 6 行，沒有一行把 5 分鐘寫成現行上限：`release.sh:49`、`RELEASE.md:35`、`HANDOVER.md:269` 是把舊的 5 分鐘當理由引用；`HANDOVER.md:91` 是 §2 v1.30.1 的出貨紀錄，照實保留；`HANDOVER.md:103`（vector-ingest 的 300 秒）、`:220`（約 3000 字）與 npm 輪詢無關。
     - `pnpm run release:docs-check` 通過（`Release doc sync check passed for v2.0.0`）。

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-09 | 建立 issue（來源：v2.0.0 發版時 npm 輪詢逾時，2026-12-08 使用者同意另開 issue）；使用者選定上限 15 分鐘；AC-1、AC-2 核准 |
| 2026-12-09 | 步驟 1、2 完成，待獨立審查 |
| 2026-12-09 | 獨立審查 [review-33d9773.md](./review-33d9773.md)：PASS（無 MUST FIX、SHOULD FIX；NICE TO HAVE 1 項需決策） |
| 2026-12-09 | TBD-2 定案：不加觀察步驟；狀態改為已完成 |

---
**建立日期**: 2026-12-09  
**分級**: Small  
**風險**: Low\
**狀態**: 已完成
