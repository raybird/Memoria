# 審查報告
- 範圍：完整交付範圍（以增量覆審取得證據）
- Reviewed BASE SHA：b4f5dd1e102b5b72c6775de27398fa0817bd1b67
- Reviewed HEAD SHA：d69c1be164d004675e85bb31560065ffe8b4369f
- Reviewed patch-id：beb37db0df18bc40e20b0a60917740abd7ca0595（`git diff BASE HEAD | git patch-id --stable` 重算相符）
- 獨立 reviewer：Claude subagent，未參與實作
- 增量覆審：上一份報告 review-ed7a630.md（PASS），增量範圍 `ed7a630018042f95d86dae28db2d30380a334cad..d69c1be164d004675e85bb31560065ffe8b4369f`，只處理該報告的建議。三項條件成立：上一份報告記完整範圍且其 HEAD 是新 HEAD 的祖先、中間沒有 merge 或改寫歷史；merge-base 仍是原 BASE；協調者已交付上一份報告與新範圍。`39ec7a0` 只動 README 與存檔報告，存檔的 `docs/issues/issue-54/review-ed7a630.md` 與我交回的內容逐字相同。

## 問題與風險

### MUST FIX

無。

### SHOULD FIX

無。

### NICE TO HAVE

- **N-1** `docs/agents/architecture.md:86`：新加的句子說摘要「is never named as the memory to replace」，但同一段後面仍寫 `supersededBy`「is the memory to replace to go back」。取代者是被自己的摘要剔除的決策時，`mark --json` 的 `supersededBy` 就是那份摘要，而且 JSON 沒有附指令。文字輸出正確，只有讀 JSON 又照這段文件操作的人會弄錯。建議在後一句補上這個例外。
- **N-2** `src/core/db/memory-attributes.ts` 的兩個新條件沒有測試守住，目前行為都正確：
  - `isDroppedBySummary` 的 id 比對：放寬成「任何 gitdec 對任何 gitsum」，測試仍全綠。我手動驗過，決策被**另一份**摘要取代時會照一般取代處理（列出理由、印出取代指令）。
  - `standingReplacement` 的 `break` 若移到 `standing = at` 之前，測試仍全綠。只有「筆記→筆記→被剔除的決策」這種鏈會看出差別，目前指向決策，正確。

兩項都不影響交付，可以留到下次修改這些檔案時處理。

## 已查核維度

其餘沿用 review-ed7a630.md。

### 上一份報告的建議

| 建議 | 結論 | 本輪證據 |
|---|---|---|
| S-1 | 已修好 | 原重現步驟不再提到摘要；提醒附日期與開頭文字。另用真正的 git 促升流程（重送摘要、剔除一則決策）重現一次，結果相同 |
| S-2 | 已修好 | 四個條件分別改壞，單元測試都失敗 |
| N-1 | 已修好 | 12 個特殊 id（`-x`、`--`、`-`、`--clear-superseded`、含單引號、雙引號、`$()`、反引號、`;`、換行、中文、反斜線）各跑取代、撤銷、`history` 三種印出的指令，36 次都 exit 0，標記正確，沒有執行到多餘命令 |
| N-2 | 已修好 | 註解已回到 `envMs` 上方 |
| N-3 | 已修好 | 兩處多餘邏輯已刪；真實資料副本 209 個相關 id 的歷史與鏈結末端和上一版完全相同 |
| N-4 | 已修好 | 改回舊決定、自我取代、循環三種情況的新訊息都成立 |
| N-5 | 已修好 | 部署用 skill 與 README 風險段已寫明說明文字救不回來 |
| N-6 | 已處理 | TBD-5 已註明是實作補充 |

### 協調者另外修正的兩個出口

判斷：正確，沒有發現副作用。

- **`standingReplacement` 遇到被剔除的決策就停**：要改回被這種決策取代的筆記時，指令指向決策；照著執行後筆記恢復，摘要與其他決策仍在召回。中間多隔一則筆記、決策已被刪除（改印撤銷指令）也都正確。
- **`isDroppedBySummary` 的 id 比對**：一份摘要的 id 若是另一份 id 在 `-` 之前的部分（`sum_1` 與 `sum_1-2`），後者的決策會被當成前者剔除的。促升產生的 id 是固定長度的十六進位字串（`src/core/db/git-summary.ts:248`），不會發生；真實資料中每一則 gitdec 都與自己的摘要相符。
- **恢復判斷只看 `at === by`**：目標已先寫成由 `by` 取代，走到目標後下一步必定回到 `by`。只標事件那一半、兩半標記不同、多則互相取代的循環都驗過，結果正確。真實資料副本中那一則自我取代的記憶也能恢復。
- **已存在、不算新問題**：摘要本身又被一則筆記取代時，`standingReplacement` 從決策出發會指到那則筆記，上一版也是如此。印出的指令可執行，指的也是真正的記憶；真實資料中沒有被取代的摘要。

### 逐檔結論

| 檔案 | 結論 |
|---|---|
| `src/core/db/memory-attributes.ts` | 正確；測試缺口見 N-2 |
| `src/core/db/memory-history.ts` | 改用共用判斷，輸出不變 |
| `src/core/db/index.ts`、`src/core/index.ts` | 只增加匯出 |
| `src/core/memoria.ts` | 只移動註解 |
| `src/cli/supersession.ts` | 正確。`commandFor`、`openingOf` 沒有改變提示的內容 |
| `src/cli/commands/recall.ts` | 一般 id 的輸出不變；`-` 開頭的 id 改印可執行的形式 |
| `tests/supersession.test.ts` | 三個新測試都對應到會失敗的改壞方式 |
| `scripts/test-memory-attributes.sh` | (Y)、(Z) 段的新檢查有效 |
| `docs/agents/architecture.md` | 大致相符，見 N-1 |
| `DEPLOYED_SKILL.md` | 與行為相符，技能檔同步檢查通過 |
| issue-54 的 README、計畫 | 核准的 Gherkin 與 `16235ed` 相同；計畫宣稱的測試數字我重跑相符。該計畫所說的 10 個變異沒有附清單，我另外做了 23 個 |
| `review-ed7a630.md` | 存檔無誤 |

### 輸出比較

- 同一串操作在 `ed7a630` 與 `d69c1be` 各跑一次（remember、mark、history、recall 三種模式、BRIEF，共 141 行）：除了識別碼與耗時，只有恢復訊息與「仍是現行」的提醒不同，都是這次要改的。
- BASE 與新 HEAD 的 recall，在真實資料副本上比 126 次：0 次不同（排除 `score`、`supersedes_count` 與耗時、識別碼、時間三個欄位）。

### 突變測試

對新增與搬動的條件做 23 個，20 個有測試失敗，3 個沒有：N-2 的兩個，以及 `--superseded-by` 後面的 id 不加引號。最後一個在上一版就沒有測試，不列為新問題；上面的 36 次執行已涵蓋，行為正確。

其中 3 個第一次因機器負載而逾時，放寬時間後重跑才採計。

### 執行的檢查

- `pnpm run check`、建置、`--help`、`bash -n`、`release:docs-check`、技能檔同步：通過。
- `pnpm run test:unit`：pass 168、fail 0。
- 35 支 `scripts/test-*.sh`：全部 exit 0。`test-memory-browser.sh` 的 p95 為 13.4 ms。
- Node 22.16.0（官方套件，SHA-256 相符）：建置、單元測試 pass 168／fail 0、`test-smoke.sh` 通過。
- `release:package` 加 `test-no-clone-install.sh`：通過。
- SCN-009 重跑：73/76（96.1%）、只列最新三則 48/76（63.2%）、別人取代的 2/22（9.1%）、其他筆記 177/658（26.9%），與上一輪相同。
- 增量內沒有外部專案名稱、記憶原文或 AI 署名。

### 限制

- GitHub 上的 CI 沒有執行；Node 22.16.0 與 no-clone 兩項是在本機的隔離副本跑的，沒有跑 macOS。
- README 的 TBD-6 所記的使用者決定，我只能從協調者的轉述得知。

## 流程判定

**PASS**

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
