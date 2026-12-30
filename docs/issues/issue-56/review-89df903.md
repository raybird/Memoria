# 審查報告

- 範圍：完整交付範圍（issue-56，單一提交）
- Reviewed BASE SHA：c5c1da3ea40b3d18b1104a8cb86469fe1765c6e6
- Reviewed HEAD SHA：89df903c8003f6a51a52f95be6b63d189e2b9027
- Reviewed patch-id：5695143ff8105fd52be3144efaf98a3e23aa31d5
- 獨立 reviewer：Claude subagent（獨立 context，未參與規劃與實作）
- 審查日期：2026-12-30

## 問題與風險

### MUST FIX

無。

### SHOULD FIX

**S-1　分不到 macOS 機器時，執行結果顯示的是 `failure`，文件寫成 `cancelled`**

- 位置：`RELEASE.md:54`、`AGENTS.md:161-162`、`.github/workflows/macos.yml:3-4`；`docs/issues/issue-56/README.md:46`（AC-6 的「顯示取消」）也是同一個說法。
- 證據：`main` 最近 20 次 CI 中，有 6 次第一次執行只有一個 macOS 工作是 `cancelled`、其他工作全部成功（run 52677613710、52494843154、52487084589、50011555432、50010458764、48828241200）。6 次整體的結論都是 `failure`。`macos.yml` 的組成相同（`package` 成功、`install` 被取消），預期結果也一樣。
- 影響：照 `RELEASE.md` 執行 `gh run list --workflow macos.yml` 的人會看到 `failure`，再照文件的說法判斷成測試失敗。這正是本 issue 想消除的誤判，而且最近 16 次推送就有 6 次（5 次是 npm 安裝工作，1 次是 issue-55 新增的工作）。打開該次執行就能看出原因，所以不列 MUST FIX。
- 建議：三處改成「執行結果是 `failure`，用 `gh run view {id}` 看到 `Install on macOS` 是 cancelled，並附註 `The job was not acquired by Runner of type hosted`，才是分不到機器」。AC-6 可補一句「工作顯示取消，該次執行的結論是 failure」，不改變核准的行為。`gh run rerun {id} --failed` 的部分沒有問題：run 52677613710 第 2 次執行只重跑被取消的工作，並成功取得第 1 次上傳的安裝包。

**S-2　AC-7 的檢查還沒做，也沒有排進後續步驟**

- 位置：`docs/issues/issue-56/README.md` 步驟 3（標為 ✅ 並對應 AC-7）與步驟 5（只對應 AC-4）。
- 說明：AC-7 的檢查是「照文件的命令執行得到結果」。目前 `gh run list --branch main --workflow macos.yml -L 1` 回 HTTP 404，因為檔案還不在預設分支，要合併後才能執行。步驟 3 的證據沒有提到這一點。`ci.yml` 那一行已實際執行，有結果。
- 建議：步驟 5 加上 AC-7，合併後執行 `RELEASE.md` 的兩個命令並記錄輸出。

**S-3　`需決策`　觸發清單漏了 `setup` 的另外兩個模組**

- 位置：`.github/workflows/macos.yml:11-25`；AC-4 的「`setup` 與 `service` 命令」。
- 說明：`setup` 的實作分在三個檔案，清單只有 `src/cli/commands/setup.ts`。`src/cli/setup-plan.ts`（寫入前的安全檢查）與 `src/cli/agent-integration.ts`（寫入 host 指引檔）沒有列入。兩者都檢查 symlink 與上層目錄，而 macOS 的 `/var`、`/tmp` 本身就是 symlink，`src/cli/runtime.ts:171` 為此有專門的例外。`test-npm-install` 會在 macOS 上走到這兩個檔案。
- 影響：只改這兩個檔案而在 macOS 出錯時，要到每週測試才會發現。README 接受的代價只寫「和安裝無關的改動」，不含這種情況。
- 待決問題：要不要把這兩個檔案加入清單？
  - 做法 A（建議）：加入。以最近 39 次推送計算，觸發次數仍是 10 次，沒有增加。
  - 做法 B：維持現狀，並在 README 寫明接受這個缺口。

### NICE TO HAVE

- **N-1　安裝包不再於沒有 pnpm 的環境測試。** 變更前的 `release-macos` 沒有安裝 pnpm，是唯一以一般使用者環境執行 `test-no-clone-install` 的工作；新的 `install` 工作先裝了 pnpm。實驗：把 `src/cli/preflight.ts` 改成安裝版也要求 pnpm，重新打包後，有 pnpm 時測試通過（rc=0），沒有 pnpm 時失敗（rc=1）。目前的程式在沒有 pnpm 時通過，所以沒有現存的錯誤，只是少了一層防護。可以把下載與 `test-no-clone-install` 移到 `Setup pnpm` 之前，後面的 npm 步驟加上 `!cancelled()`；或在 README 註明。
- **N-2　`compare-ci-tests.py` 會漏報。** 它只用正規式找 `bash scripts/test-*.sh` 的文字。下列改動仍回報 OK（rc=0）：把一支測試註解掉、加上 `|| true`、步驟加 `if: false` 或 `continue-on-error`、刪掉單元測試或型別檢查、拿掉 `--frozen-lockfile`、拿掉 `!cancelled()`、改掉 cron 與手動觸發、拿掉 `needs: package`。本次 diff 沒有這些情況（見下方獨立比對），所以不影響 AC-2 的結論。建議在檔頭寫明檢查範圍，至少略過註解行。
- **N-3　兩處說法可以更準確。** `RELEASE.md:50` 的「has to be a success for the commit you release」：`release:publish` 才會建立發版提交，而且 `gh run list` 的預設輸出沒有 SHA，無法照字面核對；可改成「`main` 最新的提交」並加上 `--commit`。README 概述的 `core` 組「234～246 秒」：最近 8 次是 202～252 秒，最近 20 次是 158～252 秒。

## 已查核維度

### 驗收與證據

| 編號 | 結論 | 證據 |
|---|---|---|
| AC-1 | 通過 | 解析 HEAD 的 `ci.yml`，5 個工作展開後共 10 個，全部是 `ubuntu-latest` |
| AC-2 | 通過 | 獨立比對：用只記錄參數的替身取代 `bash`、`pnpm`、`node`，實際執行 BASE 與 HEAD 每個工作的每個 `run` 步驟。Linux 的命令沒有減少也沒有增加（安裝依賴與建置以外共 45 次）；macOS 的 4 支測試都在，`test-no-clone-install` 只多了 `!cancelled()` 條件 |
| AC-3 | 尚未驗證（步驟 4） | 以 3 份 CI 紀錄逐支計時，`core` 為 106～121 秒、`core-setup` 為 104～122 秒，與 README 相符。套到最近 20 次執行推估，全部約 2 分 07 秒～3 分 13 秒，在 3 分 30 秒以內，但最慢時餘裕只有約 17 秒 |
| AC-4 | 設定正確，實際觸發尚未驗證（步驟 4、5） | 清單涵蓋核准的項目，每個路徑都對得到檔案，`push` 與 `pull_request` 相同；缺口見 S-3 |
| AC-5 | 設定正確，GitHub 上的 SHA-256 比對尚未驗證（步驟 4） | 只有一個 macOS 工作。在 Linux 依 `macos.yml` 的順序模擬：打包、放入另一份工作目錄、安裝依賴、建置、4 支測試，全部通過；建置沒有動到下載的安裝包，SHA-256 前後相同 |
| AC-6 | 通過，用詞見 S-1 | 兩個 workflow 沒有相依；`main` 的 ruleset 只禁止刪除與強制推送，沒有必要檢查會因為工作改名或移走而卡住 |
| AC-7 | 內容已寫入；檢查未完成，見 S-1、S-2 | `ci.yml` 的查詢命令有結果，`macos.yml` 的回 404 |

核准來源與 AC-1～AC-7 相符，Small、Low 不需要核准 commit。分級與風險合理：只動 CI 設定與文件，還原一個提交即可恢復。

### 相關失敗面

- **搬移時漏掉測試或改變環境**：步驟順序、`--frozen-lockfile`、Node 版本、matrix 與 case 分組都與變更前一致。唯一的環境差異是 N-1。
- **拆組後的順序相依**：10 支腳本各用自己的暫存目錄，固定的埠號不重疊。在兩份乾淨副本、全新的 HOME 同時執行兩組，都是 rc=0（60 秒與 80 秒），工作目錄與 HOME 都沒有留下檔案。`core-setup` 以相反順序再跑一次也是 rc=0（66 秒）。
- **`macos.yml` 的語法**：GitHub 文件載明支援 YAML 錨點與別名；`actionlint` 1.7.12 檢查兩個檔案都沒有問題；沒有重複的鍵。
- **排程**：`23 1 * * 1` 以 UTC 計算，是台灣時間週一 09:23；2027-01-04 是週一。
- **權限**：下載同一次執行的 artifact 不需要額外權限，`contents: read` 足夠。
- **`!cancelled()`**：前面的步驟失敗時仍會執行，手動取消時不執行，與 AC-5 相符。
- **路徑過濾**：`push` 比對推送前後的差異，`pull_request` 比對與基準分支分開之後的差異。新增的 `macos.yml` 自己在清單內，所以草稿 PR 與合併後的推送都會觸發。`workflow_dispatch` 與 `schedule` 要檔案進入預設分支後才有效，與步驟 5 的安排一致。
- **macOS 差異的其他位置**：在 `src`、`scripts`、`skills`、`install.sh` 搜尋平台判斷與 BSD／GNU 工具差異，有 macOS 專屬分支的程式檔都在清單內；沒有專屬分支、但檢查 symlink 的兩個模組見 S-3。

### 需求、架構、安全、品質

- 需求：沒有超出範圍的改動；`release.yml`、程式、測試與安裝包都沒有變。
- 安全：`macos.yml` 的權限只有讀取，沒有使用 secrets。
- 品質：打包步驟與 `ci.yml` 的 `release` 重複，是讓兩個 workflow 互不相依的必要代價。
- 數字抽查：16 次推送有 5 次取消、3 次等 5～10 分鐘，39 次推送觸發 10 次（7 次是發版）或 17 次，沒有排隊時約 4 分 40 秒，都與 GitHub 紀錄相符；例外見 N-3。
- 文件：`CHANGELOG.md`、`docs/HANDOVER.md` §8、`AGENTS.md` 的分組表與 workflow 一致；`release:docs-check` 通過。
- issue-55：SCN-004 的行為仍成立（同一次執行在 Linux 打包、在 macOS 安裝，不影響發版），等待中的 SCN-010 不依賴被移走的工作，審查與驗收都沒有失效。它的 README 仍寫「推送到 `main` 時由 CI 執行」macOS 測試，屬於當時的紀錄；需要時可在該 issue 的 Timeline 補一列指向 issue-56。

### 限制

- 沒有在 macOS 上執行，也沒有觸發任何 workflow；`macos.yml` 的實際行為以步驟 4、5 為準。
- AC-3 的推估使用過去的執行時間，不含新分組在 GitHub 上的實測。

## 流程判定

PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
