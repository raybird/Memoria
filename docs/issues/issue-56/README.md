# Issue 56 - 縮短 CI：macOS 測試移到獨立流程，最慢的測試組拆成兩組

## 概述

推送到 `main` 之後，CI 常常要等很久，有時還會顯示失敗，但程式沒有問題。2026-12-30 查證的原因有兩個：

| 原因 | 實測 |
|------|------|
| 等 GitHub 分配 macOS 機器 | `main` 最近 16 次推送，`npm install (macos-latest)` 第一次執行有 5 次排隊滿 15 分鐘被取消（12 月 11、17、29 日），另有 3 次等了 5～10 分鐘。實際測試只要約 30 秒 |
| `core` 組的 10 支測試依序執行 | 最近 8 次是 202～252 秒，是最慢的一組。第二慢的 `http-mcp` 約 120 秒，其餘都在 80 秒以內 |

沒有排隊時，整個 CI 約 4 分 40 秒。issue-55 又加了一個 macOS 工作，分不到機器的機會變多。

本 issue 做兩件事：

1. 兩個 macOS 工作從 `ci.yml` 移到新的 `macos.yml`，合併成只用一台 Mac。只在安裝相關的檔案有改動時、每週一次，以及手動要求時執行。
2. `core` 組拆成兩組同時執行，測試一支都不少。

不做的事：

- 不改任何測試的內容，也不減少並行寫入測試的輪數。
- 不改 Memoria 的程式、安裝包與 `release.yml`。
- 不自動重跑分不到機器的工作，也不讓發版檢查 macOS 的結果。

接受的代價：和安裝無關的改動若只在 macOS 上出錯，最晚要到下一次每週測試才會發現。

## 現況

**現行 review**: review-52766dd.md

## 涉及檔案

- `.github/workflows/ci.yml` - 移除 macOS 工作，拆開 `core` 組
- `.github/workflows/macos.yml` - 新增
- `AGENTS.md` - CI 分組表與工作清單
- `RELEASE.md`、`docs/HANDOVER.md` §8 - 發版前要看哪兩個結果
- `docs/issues/issue-56/probe/compare-ci-tests.py` - 新增，AC-2 的比對腳本
- `CHANGELOG.md` - `[Unreleased]` 裡 issue-55 對 macOS 測試的說明

## 驗收條件

- **AC-1**：`ci.yml` 的所有工作都在 Linux 執行。檢查：解析 YAML，列出每個工作的機器。
- **AC-2**：測試沒有減少。`ci.yml` 各組的測試腳本集合與變更前相同，每支恰好出現一次；原本在 macOS 執行的 4 支（`test-installer-platform`、`test-service-manager`、`test-npm-install`、`test-no-clone-install`）都在 `macos.yml`。檢查：比對變更前後的腳本清單，並刻意刪掉一支確認比對會失敗。
- **AC-3**：機器沒有排隊時，CI 從開始到結束在 3 分 30 秒以內（預估 2 分 50 秒）。檢查：GitHub 上實際執行的時間。
- **AC-4**：`macos.yml` 只在下列情況執行。檢查：含這些檔案的推送有執行，只改文件的推送沒有執行，並手動執行一次。
  - 推送到 `main` 或 PR 改到這些檔案：`install.sh`、`macos.yml`、安裝包的打包腳本、上述 4 支測試與背景服務測試的驅動程式、`skills/` 裡的 shell 腳本、`setup` 與 `service` 命令（`setup` 含 `setup-plan.ts` 與 `agent-integration.ts`）、背景服務與安裝設定的模組
  - 每週一上午 9:23（台灣時間）
  - 手動執行
- **AC-5**：`macos.yml` 只用一台 Mac。它安裝的是同一次執行在 Linux 打包的安裝包；npm 安裝與安裝包兩條路徑各自回報結果，前一項失敗時仍會執行後一項。檢查：比對上傳與下載的 SHA-256；檢視步驟條件。
- **AC-6**：分不到 macOS 機器時，只有 `macos.yml` 受影響（macOS 工作顯示取消，該次執行的結論是 `failure`），`ci.yml` 的結果不受影響，並可單獨重跑。檢查：兩個 workflow 各自獨立，沒有相依。
- **AC-7**：`RELEASE.md` 寫明發版前要看 `main` 的 CI 與最近一次 macOS 測試，並附查詢命令；兩者都不會自動擋下發版。檢查：照文件的命令執行得到結果。

**核准來源**: 2026-12-30 使用者對「要我照這份規格開分支實作，審查通過後推到 GitHub 開草稿 PR 驗證，全部通過再合併進 `main` 並推送嗎？」回覆「好」（AC-1～AC-7）；同日對「要我把那兩個檔案加進觸發清單，並照上面的建議修正第 1～5 點、第 6 點只補說明嗎？」回覆「同意」（AC-4 清單補上兩個檔案、AC-6 補充結論的說明）

## 實作與驗證步驟

1. ✅ **拆開 `core` 組，移出 macOS 工作** — AC-1、AC-2、AC-6
   - 分組依實測秒數：`core` 為 `test-pure-functions`、`test-smoke`、`test-cli-memory`、`test-migrations`（約 116 秒）；`core-setup` 為 `test-memory-attributes`、`test-brief-scope`、`test-prune`、`test-utility-ranking`、`test-bootstrap`、`test-setup-onboarding`（約 117 秒）
   - 完成判準：AC-2 的比對通過，反向檢查會失敗；兩組在本機各自從乾淨狀態執行都通過
   - 證據（2026-12-30）：[compare-ci-tests.py](./probe/compare-ci-tests.py) 改動前 rc=1（`ci.yml` 有 macOS 工作、沒有 `macos.yml`），改動後 rc=0，Linux 前後都是 36 支腳本、執行 37 次（`test-smoke.sh` 另在最低 Node 版本執行一次）。刻意刪掉一支、漏列分組、重複一支而漏掉另一支、macOS 少一支、`ci.yml` 放回 macOS，各自 rc=1。兩組用 workflow 裡的命令在乾淨副本同時執行，都是 rc=0，本機 60 秒與 83 秒
2. ✅ **新增 `macos.yml`** — AC-4、AC-5
   - 一個 Linux 工作打包並上傳，一個 macOS 工作下載後測試；權限只給讀取
   - 完成判準：YAML 可解析，觸發清單裡的每個路徑都對得到 repo 裡的檔案
   - 證據（2026-12-30）：同一支比對腳本檢查 YAML、路徑、`push` 與 `pull_request` 清單相同、只有一個 macOS 工作；把一個路徑改成不存在的檔名時 rc=1。GitHub 上的實際行為由步驟 4、5 驗證
   - 審查後的修正（2026-12-30）：macOS 工作改成先測安裝包，再安裝 pnpm 與測 npm 安裝。在 Linux 的乾淨副本照這個順序執行，4 支測試都是 rc=0，建置前後安裝包的 SHA-256 相同。刻意讓安裝版也要求 pnpm 後重新打包：沒有 pnpm 時 `test-no-clone-install` rc=1，有 pnpm 時 rc=0，所以順序不能對調
3. ✅ **更新文件** — AC-7；相依：步驟 1、2
   - 完成判準：常青文件不再把 macOS 測試寫成 `ci.yml` 的一部分；`pnpm run release:docs-check` 通過
   - 證據（2026-12-30）：搜尋 `release-macos` 與「Ubuntu/macOS」，常青文件只剩歷史紀錄，以及 `docs/INSTALL.md`、`AGENTS.md` 對 npm 安裝在兩個平台都有測試的說明（仍然正確）；`release:docs-check` 通過。`RELEASE.md` 查詢 CI 結果的命令已執行並得到結果；查詢 `macos.yml` 的命令要等檔案進入 `main` 才能執行，由步驟 5 驗證
4. 📝 **獨立審查後，用草稿 PR 在 GitHub 上驗證** — AC-3、AC-4、AC-5；相依：步驟 1～3
   - 完成判準：兩個 workflow 都有實際成功的執行。macOS 分不到機器時重跑，一直分不到就先回報使用者
5. 📝 **合併後觀察** — AC-4、AC-7；相依：合併
   - 手動執行一次，並確認只改文件的推送沒有觸發；第一次每週執行是 2027-01-04（週一）
   - 執行 `RELEASE.md` 的兩個查詢命令，兩個都要得到結果

## 風險與首要驗證

**風險**: Low — 只影響 CI，還原一個提交就能恢復。最可能的錯誤是搬移時漏掉測試而沒有人發現，所以步驟 1 先做 AC-2 的比對與反向檢查。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | AC-1～AC-7 等使用者看過後核准 | 已解決（2026-12-30 全部核准） | 未核准前不開始實作 |
| TBD-2 | macOS 測試的觸發範圍。建議用 AC-4 的清單：套到最近 39 次推送會執行 10 次，其中 7 次是發版改版本號。若再加上 `package.json`、lockfile 與整個 `skills/`，會執行 17 次 | 已解決（2026-12-30 使用者照建議）：用 AC-4 的清單 | AC-4 |
| TBD-3 | 發版前是否強制檢查 macOS 結果。建議不強制，只寫進發版說明，否則又會因為分不到機器而卡住發版 | 已解決（2026-12-30 使用者照建議）：不強制 | AC-7 |
| TBD-4 | GitHub 會停用 60 天沒有任何活動的公開專案的定期執行，負載高時也可能延遲或略過 | 不影響本次交付：已知限制，不處理；發版前看最近一次結果時會發現 | AC-4 |
| TBD-5 | review-89df903 的 S-1：分不到 macOS 機器時，該次執行的結論是 `failure`，文件卻寫成取消 | 已解決（2026-12-30 使用者同意修正）：`RELEASE.md`、`AGENTS.md`、`macos.yml` 改用 `gh run view` 的附註文字判斷，AC-6 補充說明 | AC-6、AC-7 |
| TBD-6 | S-2：AC-7 的查詢命令要合併後才能完整執行，步驟沒有列 | 已解決（2026-12-30 使用者同意修正）：排進步驟 5 | AC-7 |
| TBD-7 | S-3（需決策）：觸發清單是否加入 `setup` 的另外兩個模組 | 已解決（2026-12-30 使用者同意加入）：加入 `setup-plan.ts` 與 `agent-integration.ts`；套到同樣的 39 次推送仍是執行 10 次 | AC-4 |
| TBD-8 | N-1：安裝包測試不再於沒有 pnpm 的環境執行 | 已解決（2026-12-30 使用者同意修正）：移到安裝 pnpm 之前 | AC-5 |
| TBD-9 | N-2：比對腳本認不出被註解、`\|\| true`、條件略過等情況 | 已解決（2026-12-30 使用者同意）：不修，只用於這次搬移，審查另以獨立方法確認測試沒有遺失；檔頭寫明檢查範圍 | AC-2 |
| TBD-10 | N-3：發版說明的「你要發版的提交」與 `core` 組的秒數不夠準確 | 已解決（2026-12-30 使用者同意修正）：改成 `main` 最新的提交並加上 `--commit`；秒數改為最近 8 次的範圍 | AC-7 |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-30 | 建立 issue（來源：使用者詢問 CI 為什麼要這麼久，並同意先寫規格） |
| 2026-12-30 | AC-1～AC-7 核准；TBD-1～TBD-3 定案 |
| 2026-12-30 | 獨立審查 review-89df903：PASS，另有 3 項 SHOULD FIX（1 項需決策）與 3 項 NICE TO HAVE |
| 2026-12-30 | 使用者同意修正 S-1～S-3、N-1、N-3，N-2 只補說明（TBD-5～TBD-10）；修正後增量覆審 |
| 2026-12-30 | 增量覆審 review-52766dd：PASS，另有 1 項 NICE TO HAVE（TBD-4、TBD-9 的狀態寫法），已更正，結論不變 |

---
**建立日期**: 2026-12-30  
**分級**: Small（只調整 CI 設定與說明文件，不動程式）  
**風險**: Low — 只影響 CI，容易回復  
**狀態**: 審查通過（review-52766dd）
