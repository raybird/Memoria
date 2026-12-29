# 審查報告
- 範圍：完整交付範圍（issue-54，第一次審查）
- Reviewed BASE SHA：b4f5dd1e102b5b72c6775de27398fa0817bd1b67
- Reviewed HEAD SHA：3ca3a533a387ddf50273b01c331d9451ced37100
- Reviewed patch-id：ab8c47fe5d42f7d680f32430305f7b58b9e7e3b7（`git diff BASE HEAD | git patch-id --stable` 重算相符；`git merge-base main HEAD` 等於 BASE）
- 獨立 reviewer：Claude subagent，未參與實作

## 問題與風險

### MUST FIX

**M-1 記憶已被標成取代自己時，`remember` 與 `mark` 印出的復原指令必定失敗；改回它時，兩則會一起消失**
- 位置：`src/cli/supersession.ts:14-16`、`src/core/db/memory-attributes.ts:106`（循環時回傳直接取代者，自我取代時就是它自己）、`:140-148`（從取代者往下走時，走回自己就停，不清標記）。
- 觸發條件：資料庫裡有 v3.1.1 以前留下的自我取代標記。README 概述寫明維護者的資料庫有一則。
- 重現：甲的兩個 ref 都是 `superseded_by=甲`。
  1. `remember "<甲的文字>"` 輸出「甲 目前被 甲 取代…要改回 甲，執行：memoria mark 甲 --superseded-by 甲」。照著執行得到 `--superseded-by target is this memory itself`，exit 1。在真實資料庫的副本上，對那一則實際執行，結果相同。
  2. 另有現行的丙，執行 `remember "<甲的文字>" --supersedes 丙`（或 `mark 丙 --superseded-by 甲`）：exit 0，召回從「丙」變成空的，印出的復原指令同樣失敗。BASE 的結果也是兩則都消失，等於這種資料上問題沒有修好。
- 後果：本案要解決的情況（記憶消失、指令卻回報成功）在舊資料上仍會發生，而且畫面給的是錯的做法。`history` 給的 `--clear-superseded` 是對的，兩處說法不一致。
- 違反的判準：邏輯錯誤。SCN-004 要求附上改回甲的做法；計畫第 10 行寫「取代者一定是現行」；`scripts/test-memory-attributes.sh` 的 (Y) 段說明寫「prints a command that works as printed」。
- 建議：`recordReplacement` 發現取代者被自己取代時一併清掉它的標記；`standingLines` 在取代者就是 `id` 自己時改印 `mark {id} --clear-superseded`。補上這兩種情況的測試，並照原樣執行印出的指令。

**M-2 `需決策` 取代的理由沒有跟著取代關係走，`history` 會列出錯的理由，撤銷後 BRIEF 會印出相反的說明**
- 位置：`src/core/db/memory-attributes.ts:139`（沒給理由時以 COALESCE 保留舊的 `note`）、`:117-121` 與 `:154-160`（恢復與撤銷時不動 `note`）、`src/core/db/memory-history.ts:31`、`src/core/db/brief.ts:167`（既有程式，讀同一欄）。
- 觸發條件與重現：
  1. 甲→乙（理由「乙比較便宜」）→改回甲→丁（不給理由）。`history 丁` 在甲底下列出「取代說明：乙比較便宜」，但那是另一次取代的理由。
  2. `mark 甲 --durable --note "常駐因為曾經造成停機"`，之後乙取代甲、不給理由。`history` 列出「取代說明：常駐因為曾經造成停機」。
  3. durable 的甲以理由「甲已停用，改用乙」被取代，再執行 `mark 甲 --clear-superseded`。`brief` 的常駐約束印出甲，下一行是「甲已停用，改用乙」。
- 後果：`history` 是用來回答「為什麼改」的，這時會給出錯的理由。第 3 種更直接：BRIEF 會自動載入，使用者撤銷取代後，agent 讀到的卻是「已停用」。真實資料庫副本中有 8 則常駐記憶符合第 3 種的前提，取其中一則撤銷後重產 BRIEF，已確認會印出取代理由。BASE 沒有撤銷方法，第 3 種情況是本案才會出現的。
- 違反的判準：SCN-011「當時有填 `--supersede-note` 的一併列出」，列出的必須是那一次取代的理由。
- 待決問題：`note` 同時存放 `mark --note` 與 `--supersede-note`，計畫第 12 行選擇撤銷時保留。可選做法：
  - （甲，建議）記錄取代時，`note` 一律寫成這次的理由，沒給就清空；撤銷與恢復時一併清空。不用改 schema。代價是這則記憶先前以 `mark --note` 寫的說明會消失；目前加上 `--supersede-note` 時本來就會覆蓋它。
  - （乙）另加一欄存取代理由。兩種說明都能保留，但需要 migration，與 README「無 schema 變更」不符，要修訂範圍。
  - （丙）維持現狀並在文件說明。`history` 與 BRIEF 仍會顯示錯的內容，不建議。

### SHOULD FIX

**S-1 取代鏈末端連續兩則以上被刪除時，`history` 不說明也不給復原指令**
- 位置：`src/cli/commands/history.ts:32`，只找「直接被最新一則取代、而且還存在」的記憶。
- 重現：甲→乙→丙，刪除乙與丙（甲是 durable 時，prune 就可能造成），執行 `history 甲`。輸出列出三則，沒有 ⚠ 說明，也沒有 `--clear-superseded`；甲其實已從召回消失。只刪丙時正常。
- 影響：SCN-012 的單層情況有達成，多層時少了說明。`remember "<甲的文字>"` 在同樣資料上會給出正確指令。
- 建議：最新一則已不存在時，找出沿鏈往下第一批仍存在的記憶。

**S-2 SCN-009 的對照組幾乎不可能失敗，註解的說法不成立**
- 位置：`scripts/replay-similar-hints.mts:7-8`、`:45`；引用於計畫第 54 行。
- 觸發條件：對照組把第 i 則新筆記配上第 i+1 次取代的舊記憶，但兩者多半屬於不同專案或時間不符，本來就不在候選內。76 對中只有 4 對的舊記憶有資格被列出，所以 0/76 主要來自篩選條件，不是內容比對。註解說「不看內容亂列也會得到一樣的分數」，實際上只列最近 3 則就能命中 48/76，對照組卻仍接近 0。
- 影響：verification.md 要求先確認判準會在失敗時變紅，這個對照組做不到。結論本身仍成立，我另外量過：
  - 只算有資格的配對，誤列 2/22（9%）；實際配對為 73/76（96%）。
  - 隨機列 3 則的期望值約 12/76，只列最近 3 則為 48/76，都明顯低於 73/76。
- 建議：對照組改成同專案、當時仍現行的其他舊記憶，並加上「最近 3 則」作為基準。另外，「沒有取代任何記憶的筆記」660 則中有 2 則其實取代過（跨專案與取代自己各一），應排除，對比例沒有影響。

**S-3 取代鏈中間的一則時，兩則同時現行，輸出沒有說**
- 位置：`src/core/db/memory-attributes.ts:139-144`；`docs/agents/architecture.md:86`。
- 重現：甲→乙→丙，執行 `remember "<甲的文字>" --supersedes 乙`。輸出只說甲已恢復，召回同時出現甲與丙。相同成因：甲已被乙取代後再執行 `remember 丁 --supersedes 甲`，甲改掛到丁，乙與丁同時現行，`history 乙` 顯示沒有取代紀錄。
- 影響：計畫第 50 行知道這個行為，但使用者看不到。architecture.md 寫「one memory of a chain stays in force」，與實際不符。
- 建議：目標原本已被另一則取代時，多印一行說明那一則仍是現行；同時修正 architecture.md。

**S-4 改壞後沒有測試會失敗的分支**
- 位置：`src/cli/supersession.ts:14-16`。把 `memoryRefExists(...)` 改成 `true`，三個新單元測試檔與 `test-memory-attributes.sh` 仍全綠。也就是「取代者已被刪除時改印 `--clear-superseded`」沒有測試；我手動驗證目前行為正確。
- 建議：與 M-1 的測試一起補。

### NICE TO HAVE

- **N-1** `src/cli/supersession.ts:15`、`:39`，`src/cli/commands/history.ts` 的 ⚠ 行：印出的指令沒有替 id 加引號。`sync` 匯入的 event id 可以是任意字串，`evt 1; echo X` 會印成 `memoria mark evt 1; echo X --superseded-by …`，照貼執行會跑到第二個命令；以 `--` 開頭的 id 會被當成旗標。真實資料庫的 2292 筆中沒有這類 id。建議遇到特殊字元時加引號，或不印指令。
- **N-2** `src/core/db/memory-history.ts:103`、`src/cli/commands/history.ts:27`：有分岔時依層排序，不是整體由新到舊（實測出現 12-15、12-01、12-10 的順序），標題卻寫「由新到舊」。拿掉排序函式或反轉排序，也沒有測試失敗。真實資料目前沒有分岔，但一次執行多行提示指令就會產生。
- **N-3** 重複邏輯：`memoryKeyOf` 與 `src/core/utils.ts:191` 的 `keyOf` 相同；重跑腳本自己重寫了 `similar-notes.ts:51` 的 `eventText`，產品改了，腳本不會跟著改。建議匯出共用。
- **N-4** 工作區的 `node_modules` 是 commander 14.0.3、esbuild 0.25.12，lockfile 是 15.1.0、0.28.2。計畫的測試證據若在這裡取得，就不是待交付的依賴版本。我已在照 lockfile 安裝的副本重跑，結果相同；建議執行一次 `pnpm install`。
- **N-5** `src/core/memoria.ts:687`：在空的資料根執行 `history`，會先建立資料夾與資料庫，再回報找不到；`recall` 不會建立。
- **N-6** 文件：README「涉及檔案」少列 `DEPLOYED_REFERENCE.md`；計畫第 19 行的提示範例是一行通用指令，實作是每則各印一行，沒有記入「與計畫的差異」。

## 已查核維度

### 驗收與證據

除另有註明，證據都是我在 HEAD 副本上重跑的結果。

| 編號 | 結論 | 證據 |
|---|---|---|
| SCN-001 | 達成 | session id、event id 兩種寫法都拒絕且沒有寫入；(W) 段與單元測試 |
| SCN-002 | 達成；`note` 的副作用見 M-2 | 兩個 ref 都清除，durable、sensitivity、verify 不變；未被取代或不存在時 exit 1 |
| SCN-003 | 達成；舊的自我取代資料例外，見 M-1 | 甲→乙→甲、甲→乙→丙→甲，經 remember 與 mark 都只剩甲 |
| SCN-004 | 部分達成，見 M-1 | 一般鏈、分岔、取代者已刪除時，印出的指令照原樣執行都成功；自我取代時失敗 |
| SCN-005 | 達成 | 與 `--supersedes` 寫入的標記相同；可標記 gitdec；不存在的 id 會指名 |
| SCN-006 | 達成 | 最多 3 則，三行指令全部執行後只剩新筆記；`--json` 有 `similar` |
| SCN-007 | 達成 | 其他專案、已取代、剛取代、重跑都不提示；沒有相近記憶時輸出與 BASE 相同 |
| SCN-008 | 達成 | 比對讀到壞掉的資料庫時，寫入與 exit 0 不受影響 |
| SCN-009 | 達成；對照組見 S-2 | 重跑得到 73/76（96.1%）、177/660（26.8%） |
| SCN-010 | 達成 | 見下方「沒有標記時的輸出」；HTTP 三種模式斷言通過 |
| SCN-011 | 部分達成，見 M-2 | 三層鏈由任一 id 查詢都正確；理由可能屬於另一次取代 |
| SCN-012 | 達成；多層刪除見 S-1 | 自我取代、互相取代、單層取代者刪除都正常結束並有說明 |

- 核准：`16235ed` 含完整的 SCN-001～SCN-012、核准來源與「全部 Scenario 於 2026-12-29 核准」。到 HEAD 為止 Gherkin 區塊沒有變動，README 只改了涉及檔案、核准 commit 與狀態。
- README 數字：門檻表在目前資料上為 0.10：75/76、36.4%；0.12：73/76、26.8%；0.15：69/76、15.9%。比 README 多一次取代，其餘吻合。12-01 前後為 50/50 與 23/26。最大專案 468 則吻合。
- 計畫宣稱的基準：把新測試放到 BASE 上，baseline 連跑 3 次都是 pass 2、fail 0；整個 `supersession.test.ts` 在 BASE 為 pass 3、fail 21。

### 相關失敗面

- 沒有標記時的輸出：真實資料庫副本上，14 個查詢 × 3 種模式 × 3 種情況（有標記、有標記加 `--include-superseded`、清空標記）共 126 次比較 BASE 與 HEAD。只去掉 recall_id、時間、延遲與分數的微小時間差；除 `supersedes_count` 外差異為 0，清空標記時沒有任何命中帶這個欄位。
- 既有語意：`remember` 與 `mark` 既有旗標逐一比對 BASE，輸出與 exit code 相同，只有「nothing to mark」的錯誤訊息多列兩個新旗標。`server.ts`、`brief.ts`、`recall.ts`、`recall-vector.ts`、`utils.ts`、`src/ui/` 都沒有改動；HTTP `/v1/remember` 走 `core.remember`，不經過本案程式。git 促升仍用自己的標記函式，`test-repo-promotion.sh` 通過。
- 並行：6 個程序同時把 6 則標成環狀取代，最後正好 1 則現行；兩則互標重複 3 次，每次都剩 1 則。標記與循環處理在同一個 immediate transaction 內。
- 舊資料庫：沒有 `verify_cmd` 欄位或沒有 `memory_attributes` 表時，`history`、`recall`、`mark` 都不會崩潰。
- 匯入的 session：取代整個 session 只標 session 本身，它的 event 仍會被召回與提示，與 BASE 的逐列規則一致。
- 提示耗時：計分 500 則約 36 ms、10000 則約 0.44 秒（每則 180 字的合成資料）。

### 測試真偽（23 個變異）

- 18 個有測試失敗，包括：不恢復、只清一半、只看一層、不查是否存在、門檻 0.30、上限 4、不加權、同分排序、理由遺失、則數只算直接取代、`history` 的兩種說明。
- 5 個沒有測試失敗：
  - 取代者已刪除的指令分支（S-4）。
  - 分岔排序兩個（N-2）。
  - 門檻改成 0.08：測試樣本是 0.0675 與 0.364，只夾住範圍，精確值靠重跑腳本把關，可接受。
  - `immediate` 改成 `deferred`：第一個語句就是寫入，行為等價，不是缺口。

### 需求、架構、安全、品質

- 架構：邏輯在 core，CLI 只負責文字；沒有新依賴、migration 或 HTTP 端點；讀取路徑都用唯讀連線，走訪都有防循環。
- 安全：提示與指令不會自動執行；id 未加引號見 N-1。
- 文件：CLI、API 中英文一致；OPERATIONS、SPEC、AGENTS、CHANGELOG、部署用 skill 與實作相符，例外見 S-3。`release:docs-check` 與 skill 同步檢查通過。
- 公開性：diff 與 commit 訊息比對過副本裡的所有專案名稱與記憶內容，沒有外部專案名稱、記憶原文或 AI 署名。

### 實際執行的檢查

- 照 lockfile 安裝的 HEAD 副本（Node 22.20.0，已清掉 M-4 的環境變數）：`pnpm run check`、build、`--help`、`test:unit`（155 pass、0 fail）、`test-memory-attributes`、`test-cli-memory`、`test-http-api`、`test-smoke`、`test-bootstrap`、`test-memory-browser`（p95 10.5 ms）、`test-npm-install`、`check-release-doc-sync`、`check-deployed-skill-sync`，全部 exit 0。
- 使用工作區 node_modules 的 HEAD 副本：`ci.yml` 的 core、adapters、wiki、http-mcp、repo 其餘腳本，加上 `test-installer-platform`、`test-service-manager`，除下方說明的 `test-bootstrap` 外全部 exit 0。
- `bash -n`：`install.sh` 與兩支修改過的測試腳本通過。

### 豁免、待確認與限制

- 沒有 Gate 豁免。TBD-4（GitHub #17～#23 的去向）待確認，不影響本次交付。
- `test-bootstrap.sh` 第一次失敗，是我把它和其他腳本在同一份副本平行執行造成的；單獨在照 lockfile 安裝的副本重跑通過。
- 沒有執行：Node 22.16.0 的 `min-node-smoke`、`test-no-clone-install.sh`（與計畫揭露的相同）。
- 沒有核對：README 的語意查詢數字（74/75、52/75），以及「6 對漏標記憶在 0.12 時都會出現提示」。

## 流程判定
RETURN TO execute-task

M-1、M-2 修正後可做增量覆審；M-2 需先由使用者選擇做法。
