# Issue 49 - `release.sh publish` 等 npm 的上限從 5 分鐘拉長到 15 分鐘 (Small)

## 概述

`release.sh publish` 的最後一步以 `npm view @raybird.chen/memoria@<version> version` 輪詢，等 registry 查得到新版（issue-24）。上限是 `NPM_POLL_ATTEMPTS` × `NPM_POLL_INTERVAL`，預設 30 次 × 10 秒 = 5 分鐘；逾時就以非 0 結束，訊息說明發版其實已成功、tag 不可重用。

2026-12-08 發 v2.0.0 時這個上限不夠：release workflow 的 npm publish 在 14:02:50 成功（日誌寫 `package is being processed`），registry 到 14:10:35 才查得到 2.0.0，前後約 7 分 45 秒。腳本在 5 分鐘時以 `✗ npm does not serve 2.0.0 after 300s.` 結束，exit 1；GitHub Release 與已發布產物的 parity 都已通過，npm 是在背景繼續輪詢才確認的。issue-24 定 5 分鐘時（v1.30.0），registry 只落後幾分鐘。

2026-12-09 使用者選定新上限 15 分鐘（10 秒 × 90 次），約是這次實測的 2 倍。

不做：
- 不改輪詢間隔（維持 10 秒）、查詢方式、檢查順序與逾時訊息。
- 不改 `NPM_POLL_ATTEMPTS`、`NPM_POLL_INTERVAL` 可由環境變數覆寫的行為。
- 不動 `release.yml` 與 `release.sh` 的其他段落。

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
- **核准 commit**: 待提交
- **核准來源**: 2026-12-08 使用者對「把 npm 輪詢上限從 5 分鐘拉長」的建議回覆「好」，決定開本 issue
- **核准來源**: 2026-12-09 使用者選「15 分鐘（建議）」，上限定為 10 秒 × 90 次
- **核准來源**: 2026-12-09 使用者選「全部核准並提交到 main（建議）」，核准 AC-1、AC-2

**風險**: Low — 只改發版腳本的一個預設值與相關文件，不影響已發布的版本與 workflow；改錯的後果是發版最後一步誤報或多等，可以手動補驗。真正的證據是下一次發版不用人工介入就能跑完。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | AC-1、AC-2 待核准 | 已解決（2026-12-09 全部核准） | AC-1、AC-2 |

## 實作與驗證步驟

1. **AC-1：`NPM_POLL_ATTEMPTS` 預設值改為 90** — 產出：`scripts/release.sh`；相依：無；完成判準：AC-1 的三個 harness 情境都符合，並先在改動前取得紅燈（第 60 次才查得到的情境 rc 1、呼叫 30 次）；`bash -n scripts/release.sh` 通過
2. **AC-2：文件改寫** — 產出：`scripts/release.sh` 註解、`RELEASE.md`、`docs/HANDOVER.md`、`CHANGELOG.md`；相依：步驟 1；完成判準：AC-2 的 grep 沒有過時結果；`pnpm run release:docs-check` 通過

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-09 | 建立 issue（來源：v2.0.0 發版時 npm 輪詢逾時，2026-12-08 使用者同意另開 issue）；使用者選定上限 15 分鐘；AC-1、AC-2 核准 |
