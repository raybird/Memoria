# 審查報告
- 範圍：完整交付範圍（以增量覆審取得證據）
- Reviewed BASE SHA：b4f5dd1e102b5b72c6775de27398fa0817bd1b67
- Reviewed HEAD SHA：ed7a630018042f95d86dae28db2d30380a334cad
- Reviewed patch-id：dce88c3a2a80bef3e0d6e4cfb85d66b8cd12b4a4（`git diff BASE HEAD | git patch-id --stable` 重算相符）
- 獨立 reviewer：Claude subagent，未參與實作
- 增量覆審：上一份報告 review-3ca3a53.md（RETURN TO execute-task），增量範圍 `3ca3a533a387ddf50273b01c331d9451ced37100..ed7a630018042f95d86dae28db2d30380a334cad`。三項條件成立：上一份報告記完整範圍且其 HEAD 是新 HEAD 的祖先、中間沒有 merge 或改寫歷史；merge-base 仍是原 BASE；協調者已交付上一份報告與新範圍。存檔的 `docs/issues/issue-54/review-3ca3a53.md` 與我交回的內容逐字相同。

## 問題與風險

### MUST FIX

無。

### SHOULD FIX

**S-1 「仍是現行」的提醒只印 id，而且會把 git 摘要當成取代者**
- 位置：`src/core/db/memory-attributes.ts:147`、`:162`，`src/cli/supersession.ts:26-28`（本次增量新增）。
- 觸發條件：git 摘要重送後不再列出某則決策，那則 gitdec 會被標成由自己的摘要（gitsum）取代。之後使用者再用一則筆記取代這則 gitdec。
- 重現：`gitdec-X-0` 已標成被 `gitsum-X` 取代，執行 `remember "…" --supersedes gitdec-X-0`。輸出「gitsum-X 先前也取代了同一則記憶，仍是現行；若它也被 … 取代，執行：memoria mark gitsum-X --superseded-by …」。照著執行後，整份合併摘要從召回消失。
- 影響：提醒的本意是「還有另一個決定同時現行」，但摘要不是決定。一般情況也只印 id，沒有開頭文字，agent 無法照這一行判斷要不要執行。真實資料副本中目前沒有這種標記（gitdec 被取代 3 則，都不是由自己的摘要取代），標錯也能撤銷，所以不列 MUST FIX。
- 建議：略過「決策由自己的摘要取代」這種情況，沿用 `memory-history.ts:33` 的判斷；提醒比照提示，附上日期與開頭文字。

**S-2 `stillLive` 的篩選條件大多沒有測試**
- 位置：`src/core/db/memory-attributes.ts:147`、`:162-163`。
- 下列改壞後，三個單元測試檔與 `test-memory-attributes.sh` 仍全綠：
  - 拿掉 `id !== by`：重複記錄同一次取代時，會印出「被自己取代」的指令。
  - 拿掉 `id !== supersededBy`：同一則會印兩次提醒。
  - 拿掉 `refExists`：會列出已刪除的記憶，指令必定失敗。
  - `standingReplacement` 改成只看直接取代者：甲→乙→丙，再由丁取代甲時，不會指出仍現行的丙。
- 四種情況我都手動驗過，目前行為正確，屬於證據持久力不足。建議各補一個斷言。

### NICE TO HAVE

- **N-1** `src/cli/supersession.ts:5`：以 `-` 開頭的 id 加了引號仍會被當成旗標，指令以錯誤結束，沒有副作用。改印 `mark --superseded-by {新 id} -- {舊 id}` 即可。另外，拿掉單引號跳脫也沒有測試失敗；我以含單引號、`$()` 與反引號的 id 驗過，目前正確。
- **N-2** `src/core/memoria.ts:186-188`：`standingFields` 插在 `envMs` 與它的註解之間，「A positive number of milliseconds…」現在看起來在說明 `standingFields`。
- **N-3** 可簡化：`memory-attributes.ts:156` 的 `|| targetKeys.has(at)` 是多餘的，目標在走訪前已寫成由 `by` 取代，走到目標後下一步必定回到 `by`（拿掉後測試與行為都不變）；`memory-history.ts:106` 的初始 `ready` 也會在迴圈第一輪重新加入，可用空集合開始。
- **N-4** `src/cli/supersession.ts:18`：恢復的是「取代自己」的舊資料時，輸出仍寫「先前取代它的決定又改回來了」，原因不正確。
- **N-5** 清空說明的代價可以寫得更明顯：
  - 部署用的 skill 要 agent 執行 `mark … --superseded-by …`，並說 `--clear-superseded` 可以撤銷，但沒提先前 `mark --note` 的文字救不回來。
  - issue README 風險段的「標錯不會刪除資料」也因此不完全成立。
  - OPERATIONS、SPEC、CHANGELOG 已寫明。
- **N-6** README 的 TBD-5 把「同一次取代重複記錄時保留原本的理由」寫在使用者決定的同一句。這是實作時補的細節，建議註明，並在交付時告知使用者。這一節屬於記帳區段，PASS 後可以修改。

## 已查核維度

其餘沿用 review-3ca3a53.md。

### 上一份報告的發現

| 發現 | 結論 | 本輪證據 |
|---|---|---|
| M-1 | 已修好 | 自我取代的甲：印出的指令改為 `--clear-superseded`，照原樣執行 exit 0；`--supersedes 丙` 與 `mark 丙 --superseded-by 甲` 之後都只剩甲。真實資料副本的那一則也成功 |
| M-2 | 已修好 | 上次三個重現都不再出現錯的理由。真實資料副本中 8 則符合前提的常駐記憶全部撤銷後，BRIEF 沒有任何一則印出取代理由 |
| S-1 | 已修好 | 末端連續兩則被刪除時有說明與指令，執行後恢復 |
| S-2 | 已修好 | 見下方「重跑腳本」 |
| S-3 | 已修好；延伸問題見本輪 S-1 | 取代中間一則、另一則再取代同一目標、較長的鏈都指出仍現行的那一則；architecture 與 OPERATIONS 已更正 |
| S-4 | 已修好 | 把該分支改壞，(Y) 段失敗 |
| N-1 | 大致修好 | 含空白、`;`、單引號、`$()`、反引號、換行、中文的 id 都成功標記，沒有執行到多餘命令；`-` 開頭見本輪 N-1 |
| N-2 | 已修好 | 分岔時依日期由新到舊，且不排在取代者之前；真實資料抽 40 則檢查，順序與重複都沒有問題 |
| N-3 | 部分處理，可接受 | 腳本改用產品的 `eventText`；`utils.ts` 不在本案可改範圍 |
| N-4 | 已處理 | 工作區為 commander 15.1.0、esbuild 0.28.2 |
| N-5 | 已修好 | 空資料根執行 `history` 後沒有任何新檔案 |
| N-6 | 已補 | README 檔案清單與計畫步驟 4 |

### M-2 的使用者決定與兩點補充

- 實作符合選項甲：記錄取代時只存這次的理由，沒給就清空；撤銷與恢復時清空。
- 「同一次取代重複記錄且沒給理由時保留」合理，沒有超出決定的範圍。它不會讓別次的理由出現，只避免重跑指令時遺失理由。揭露方式見 N-6。
- 「git 促升不動使用者的 note，`history` 不當成理由」合理。那是自動流程，不該清掉使用者寫的文字；gitdec 的 id 一定以所屬 gitsum 的編號開頭，真實資料 1556 則都符合。

### 被改掉的既有測試

- 原測試斷言「取代者卡在循環裡，維持隱藏」，就是 M-1 的錯誤結果，修改有理由，不是放寬。
- 新測試把兩件事分開：取代者在循環內要恢復；循環在更遠處時不恢復，也不會卡住。拿掉 `seen` 檢查後，該測試卡住並在 15 秒逾時，確認仍有守住。

### 增量內每個檔案

- `src/core/db/memory-attributes.ts`：清除、恢復與 `stillLive` 正確，全部在同一個 immediate transaction 內；見 S-1、S-2、N-3。
- `src/core/db/memory-history.ts`：排序與理由判斷正確。
- `src/core/db/similar-notes.ts`：只匯出 `eventText`，行為不變。
- `src/core/memoria.ts`、`src/core/types.ts`：新欄位只在適用時出現；`history` 改為真正唯讀。見 N-2。
- `src/cli/supersession.ts`、`src/cli/commands/history.ts`、`mark.ts`、`recall.ts`：輸出與指令正確；見 S-1、N-1、N-4。
- `scripts/replay-similar-hints.mts`、`scripts/test-memory-attributes.sh`、`tests/supersession.test.ts`：斷言有效；缺口見 S-2。
- `CHANGELOG.md`、`SPEC.md`、`docs/OPERATIONS.md`、`docs/agents/architecture.md`：與行為一致。
- issue 的 `README.md`、`implementation-plan.md`：Gherkin 區塊與核准 commit `16235ed` 完全相同；`## 現況` 位在概述之後；數字屬實。見 N-5、N-6。
- `review-3ca3a53.md`：與原報告相同。

### 受影響但未改動的程式

- recall：真實資料副本上比較 BASE 與新 HEAD 126 次（14 個查詢、3 種模式、3 種情況），除 `supersedes_count` 外差異為 0；清空標記時完全相同。
- brief、UI 的 memory-browser：都直接讀 `note`，撤銷後已是空值，不會再顯示舊理由。
- git 促升：仍使用自己的標記函式，不覆蓋使用者的取代，也不動 `note`。
- prune、export、migrations：只讀 retention 與 sensitivity，不受影響；沒有 `memory_attributes` 表的舊資料庫可以執行 `history`。
- 半標記的舊資料：只有一半有標記時，重新記錄或撤銷都會處理兩半。兩半指向不同取代者時，理由可能沿用錯的一半，但真實資料中沒有這種列，現行寫入路徑也不會產生。
- 並行：三則同時互標，重複 5 次，每次都剩 1 則現行。

### 重跑腳本

- 重跑結果與計畫相同：73/76（96.1%）、只列最近 3 則 48/76（63.2%）、別則取代的舊記憶 2/22（9.1%）、其他筆記 177/658（26.9%）。
- 新基準有意義：只列最近 3 則在「別則取代的舊記憶」上是 14/22（64%），與它的 63% 幾乎相同。不看內容的做法兩個數字會接近，產品的 96% 對 9% 才代表有在比對內容，與註解的說法相符。

### 變異測試（針對新增邏輯，23 個）

- 16 個有測試失敗。
- 7 個沒有測試失敗：
  - `stillLive` 相關 4 個（S-2）。
  - 單引號跳脫 1 個（N-1）。
  - 已刪除記憶的排序位置 1 個，只影響顯示順序。
  - `targetKeys.has(at)` 1 個，是等價變異（N-3）。

### 實際執行的檢查

- 環境：新 HEAD 的隔離副本，Node 22.20.0，lockfile 版本的依賴，已清掉 M-4 的環境變數；同時執行的腳本各用一份副本。
- `pnpm run check`、`pnpm run test:unit`（165 pass、0 fail）。
- 35 支腳本全部 exit 0：`ci.yml` 的 core、adapters、wiki、http-mcp、repo 五組，加上 `test-installer-platform`、`test-service-manager`、`test-npm-install`。
- build、`--help`、`release:docs-check`、`check-deployed-skill-sync`、`bash -n` 通過。
- 公開性：增量內容與 commit 訊息沒有外部專案名稱、記憶原文或 AI 署名。

### 豁免、待確認與限制

- 沒有 Gate 豁免。TBD-4 仍待確認，不影響本次交付。
- 沒有執行 `min-node-smoke` 與 `test-no-clone-install.sh`，與上一份報告相同，由 CI 執行。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
