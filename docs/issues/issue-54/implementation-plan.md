# Issue 54 實作計畫

風險與首要驗證見 [README](./README.md#風險與首要驗證)。全部 Scenario 已於 2026-12-29 核准。

## 設計方案

- **儲存**：沿用 `memory_attributes.superseded_by` 與 `note`，不加 migration。一則 CLI 筆記的兩個 ref（`note-`、`noteev-`）一律一起讀寫，用 `notePairOf` 配對。
- **取代檢查**：抽成 core 內部共用的一段，`rememberNote` 的 `--supersedes` 與 `markMemory` 的 `--superseded-by` 都走它。
  - 目標與取代者是同一則（含配對的 ref）時拒絕，在任何寫入之前判斷。
  - 寫入標記後，從取代者沿 `superseded_by` 往下走；若會走回目標，就清掉取代者自己的標記。以最後一次的指示為準，所以取代者一定是現行。沿途記錄走過的 ref，既有的循環資料不會造成無限迴圈。
  - 取代者被另一條無關的記憶取代時不處理，只在輸出說明它目前看不到（與 SCN-004 同一句）。
- **撤銷**：`mark {id} --clear-superseded` 把該記憶兩個 ref 的 `superseded_by` 設為 NULL。`upsertMemoryAttributes` 的 COALESCE 無法清空，另寫一個更新；既有的 `clearSupersededBy` 要求指定取代者，仍留給 git 促升使用。`note` 一併清空：它和 `mark --note` 共用欄位，記錄取代時只存這一次的理由（TBD-5，2026-12-29 使用者決定，取代原本「保留」的設計）。
- **旗標互斥**：`--superseded-by` 與 `--clear-superseded` 不能同時使用。`--superseded-by` 可搭配既有的 `--note`。
- **相近記憶**：新檔 `src/core/db/similar-notes.ts`，唯讀連線。
  - 候選：同專案、現行的 `DecisionMade`／`SkillLearned` event，不含自己。取決策或技能的主文，不含理由。
  - 計分：`tokenizeQuery` 斷詞後取集合，每個詞以「出現在越少候選中越重」加權，算兩個集合的餘弦相似度。加權為 `ln(1 + N / (1 + df))`，N 是候選數，df 是含有該詞的候選數。
  - 取分數 0.12 以上的前 3 名，同分時較新的在前。門檻寫成具名常數，註解連到 README 的量測表。
  - 只在 `created: true` 時由 `remember` 命令呼叫，並包在 try/catch，做法與 `measureVectorCoverage` 的提示相同。`rememberNote` 的回傳不變，所以 setup 的探測流程不受影響。
- **提示輸出**：列在 vector coverage 那行之前。

  ```text
  - 可能已過時的現行記憶（內容相近，請自行判斷）：
    · 2026-12-22 note-1a2b…：快取層改用方案甲…
    確定已被這則取代時執行：memoria mark {舊 id} --superseded-by {新 id}
  ```

- **召回則數**：在 `recall()` 附加 git 來源的同一段，對要回傳的命中查「直接或間接被它取代的記憶數」，大於 0 才加 `supersedes_count`。一則筆記的兩個 ref 只算一則。失敗時略過，不影響召回。
- **演變查詢**：core 新增 `memoryHistory(refId)`，回傳 `MemoriaResult`。先沿 `superseded_by` 走到最新的一則，再往回收集所有被取代的記憶，依時間由新到舊。CLI 是 `memoria history {id} [--json]`。
- **BRIEF、HTTP 端點、UI 不改**。HTTP `/v1/recall` 的命中會多出 `supersedes_count`，與 `verify`、`superseded_by` 一樣只在適用時出現。

## 使用方式對照

| 情境 | 變更前 | 變更後 |
|------|--------|--------|
| 寫完才發現舊記憶過時 | 一字不差地重跑 `remember` 並加 `--supersedes` | `memoria mark {舊 id} --superseded-by {新 id}` |
| 標錯了 | 改資料庫 | `memoria mark {id} --clear-superseded` |
| 想知道為什麼改成現在這樣 | 猜關鍵字跑 `recall --include-superseded` | `memoria history {id}` |

## 實作步驟

1. ✅ **基準（SCN-010 的回歸前提）** — 在 `tests/` 固定沒有標記與有取代標記兩種資料的 recall 輸出（去掉 `recall_id`、延遲與隨時間變動的分數），期望值寫成字面值。相依：無。
   - 完成判準：在未修改的程式碼上通過，連跑 3 次結果相同。
   - 完成證據：✅ 2026-12-29。`tests/supersession.test.ts` 的 baseline 區塊：沒有標記的兩則，以及甲→乙→丙的預設檢視與 `include_superseded`，逐欄比對字面值（去掉時間、分數與本 issue 新增的 `supersedes_count`）。在 `16235ed` 的程式碼上連跑 3 次都是 pass 2、fail 0。
2. ✅ **SCN-001～SCN-005：取代檢查、撤銷與直接標記** — 先寫斷言取得紅燈；SCN-001 與 SCN-003 的紅燈即 v3.1.1 已重現的兩種消失。再實作共用檢查、`mark` 的兩個旗標與 SCN-004 的說明。相依：步驟 1。
   - 完成判準：斷言綠燈，含失敗時資料庫沒有寫入、兩個 ref 一致、其他標記不變；`test-memory-attributes.sh` 既有段落不改而全綠。
   - 完成證據：✅ 2026-12-29。
     - 紅燈（core）：`node --import tsx --test tests/supersession.test.ts` 為 pass 4、fail 12。自我取代被接受（actual true）、甲→乙→丙→甲之後召回是空的、`mark` 沒有撤銷。SCN-005 有兩個測試當時就通過，因為 core 的 `markMemory` 會照寫任何 `superseded_by`，缺的是驗證與 CLI 旗標；測試因此加上「存的必須是 session id」的檢查。
     - 紅燈（CLI）：`test-memory-attributes.sh` 新增的 (W) 段對 v3.1.1 的 `dist` 執行，停在「self --supersedes accepted」。
     - 綠燈：`recordReplacement`、`undoReplacement` 在一個 immediate transaction 內寫標記並處理循環。`tests/supersession.test.ts` pass 18、fail 0；`test-memory-attributes.sh`（含新增的 W、X、Y 段，既有段落未改）、`test-cli-memory.sh`、`test-repo-promotion.sh` 都 exit 0；`pnpm run test:unit` pass 136、fail 0；`pnpm run check` 通過。
     - 與設計的差異：SCN-004 的說明指出的是整條取代鏈目前現行的那一則，不是當初直接取代它的那一則。甲→乙→丙之後要改回甲，得取代丙；若只取代乙，甲、丙會同時現行。輸出的指令在 (Y) 段照原樣執行過。
3. ✅ **SCN-009：比對程式與真實紀錄重跑** — 實作 `similar-notes.ts`，單元測試用人工推導分數的小資料。重跑腳本呼叫同一個計分函式，對資料庫副本執行，只輸出彙總數字。相依：步驟 2。
   - 完成判準：兩個比例達標。先以打亂新舊配對的對照組確認腳本會得到明顯較低的比例。未達標時停在這一步，回到規格討論，不接步驟 4。
   - 完成證據：✅ 2026-12-29。
     - 重跑：`node --import tsx scripts/replay-similar-hints.mts <副本>`，副本以 `VACUUM INTO` 產生。同專案的取代 73/76（96.1%）出現在提示中（判準 ≥90%）；沒有取代任何記憶的筆記 177/658（26.9%）出現提示（判準 ≤30%）；只列最近 3 則的基準是 48/76（63.2%）；新筆記列到「由別則筆記取代的舊記憶」的比例是 2/22（9.1%，只算當時有資格被列出的）。原本的對照組 0/76 幾乎不可能失敗，依 review-3ca3a53 的 S-2 換成這兩項。取代總數比建立規格時多一次，是同日新增的紀錄。
     - 單元：`tests/similar-notes.test.ts` 先對空實作取得 fail 4，實作後 pass 7、fail 0；分數以人工推導的小資料斷言。分別拿掉「排除已被取代」「限同專案」「排除自己」三個條件，測試都會失敗。
4. ✅ **SCN-006～SCN-008：remember 的提示** — 先在 `test-cli-memory.sh` 與單元測試寫斷言取得紅燈，再接到命令。以故障注入驗證 SCN-008。相依：步驟 3。
   - 完成判準：斷言綠燈；照著輸出的指令原樣執行可完成取代；沒有相近記憶時，輸出與變更前逐字相同。
   - 完成證據：✅ 2026-12-29。
     - 紅燈：`tests/remember-hint.test.ts` pass 2、fail 4（沒有提示、沒有 `similar`）。先通過的兩個是「沒有相近記憶」與「比對失敗」，當時還沒有提示，本來就成立。
     - 綠燈：pass 6、fail 0。SCN-008 讓比對讀到壞掉的資料庫檔；拿掉 `similarHints` 的 try/catch 後該測試失敗，證明有測到。
     - 照著執行：`test-memory-attributes.sh` (Z) 段取出印出的指令原樣執行，舊記憶退出召回。
     - 與計畫的差異：CLI 斷言放在 `test-memory-attributes.sh`（取代標記的測試都在這裡）與單元測試，`test-cli-memory.sh` 沒有修改，用來確認既有輸出不變。提示範例是一行通用指令，實作改成每則各附一行完整指令，才能原樣執行（SCN-006）。
5. ✅ **SCN-010～SCN-012：召回則數與 history** — 先寫斷言取得紅燈，再實作。SCN-012 的自我取代資料直接寫進測試資料庫。相依：步驟 2。
   - 完成判準：斷言綠燈；步驟 1 的基準不變；HTTP 的命中欄位在 `test-http-api.sh` 斷言。
   - 完成證據：✅ 2026-12-29。
     - 紅燈：`tests/supersession.test.ts` 新增的 6 個測試全部失敗（沒有 `supersedes_count`、沒有 `memoryHistory`）；`test-http-api.sh` 新增的 issue-54 段對 `01d0ad5` 的 build 執行，得到「want …:2, got …:absent」。
     - 綠燈：`pnpm run test:unit` pass 155、fail 0，包含步驟 1 的基準；`test-memory-attributes.sh`、`test-cli-memory.sh`、`test-http-api.sh` 都 exit 0；`pnpm run check` 通過。
     - SCN-012 的自我取代、互相取代、取代者已刪除，單元測試驗查詢結果，(Z) 段驗 CLI 的說明文字。
6. ✅ **回歸與常青文件** — 跑 CI Parity Checklist 的靜態檢查與 core、adapters、http-mcp、repo 組，另跑 `test-npm-install.sh`；本機依地雷 M-4 清掉環境變數。更新 README「涉及檔案」列出的文件，`docs/CLI.md`、`docs/API.md` 與 `.zh-TW.md` 同步，`AGENTS.md` 的命令清單加上 `history`。部署用的 skill 補一句：看到提示時逐則判斷，只標記確定被取代的。相依：步驟 1～5。
   - 完成判準：上述測試全綠，`release:docs-check` 通過；提交前跑 `detect_changes` 或核對差異範圍。
   - 完成證據：✅ 2026-12-29，Node 22.20.0，已清掉地雷 M-4 的環境變數。
     - `ci.yml` 的 core、adapters、wiki、http-mcp、repo 五組共 31 支腳本，加上 `test-npm-install.sh`、`test-installer-platform.sh`、`test-service-manager.sh`，全部 exit 0。`test-memory-browser.sh` 有效能門檻，單獨執行，10004 筆事件的 p95 為 13.9 ms。
     - `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`bash -n install.sh`、`release:docs-check`、`check-deployed-skill-sync.mjs` 都通過；`pnpm run test:unit` pass 155、fail 0。
     - `detect_changes` 標為 critical，原因是 `recall`、`rememberNote`、`MemoriaCore` 在多條流程上；受影響的流程（CLI、HTTP、UI 的 recall，remember，mark）都在上述腳本的範圍內。
     - 當時未執行 Node 22.16.0 的 `min-node-smoke` 與 `test-no-clone-install.sh`；已於增量複審後補跑，見下方「增量複審建議的修正」。

### 第一次審查的修正（review-3ca3a53）

| 發現 | 處理 | 證據 |
|---|---|---|
| M-1 | 已修：取代者被標成取代自己或卡在循環裡時，記錄取代會一併恢復它；印出的指令改用 `--clear-superseded` | `tests/supersession.test.ts` 與 (Y) 段，修正前紅燈，印出的指令照原樣執行 |
| M-2 | 已修，依使用者 2026-12-29 對 TBD-5 的決定：記錄取代時 `note` 只存這次的理由，沒給就清空；撤銷與恢復時清空；同一次取代重複記錄時保留。git 促升不寫理由，使用者寫的說明保留，`history` 不把它當理由 | `tests/supersession.test.ts` 的 TBD-5 區塊修正前 fail 4；(X) 段確認撤銷後 BRIEF 不再印出理由 |
| S-1 | 已修：取代鏈末端連續多則被刪除時，`history` 找出仍存在的第一批並附復原指令 | (Z) 段 |
| S-2 | 已修：對照改成「只列最近 3 則」與「別則取代的舊記憶」 | 步驟 3 的數字 |
| S-3 | 已修：回傳 `stillLive`，輸出指出仍是現行的另一則與指令；architecture.md、OPERATIONS.md 同步 | 單元測試與 (Y) 段，修正前紅燈 |
| S-4 | 已補：取代者已刪除時的指令 | (Y) 段 |
| N-1 | 已修：印出的 id 需要時加引號 | (Z) 段以含 `;` 與空白的匯入 id 執行印出的指令 |
| N-2 | 已修：`history` 依日期由新到舊，但不排在取代它的那一則之前 | 單元測試，修正前紅燈 |
| N-3 | 部分處理：重跑腳本改用產品的 `eventText`。`memoryKeyOf` 與 `utils.ts` 的內部函式維持各自一份，因為 `utils.ts` 不在本 issue 的修改範圍，而那個函式用在效用排序 | — |
| N-4 | 已處理：`pnpm install --frozen-lockfile`，之後的檢查都用 lockfile 的版本 | `commander` 15.1.0、`esbuild` 0.28.2 |
| N-5 | 已修：空的資料根執行 `history` 不建立任何檔案 | 單元測試，修正前紅燈 |
| N-6 | 已補 README 的檔案清單與步驟 4 的差異 | — |

修正後（2026-12-29，lockfile 版本的依賴）重跑步驟 6 的全部檢查：35 支腳本、型別檢查、建置、文件與技能檔檢查都通過，`pnpm run test:unit` pass 165、fail 0（含 M-2 的修正）。對新邏輯做 12 個變異，全部有測試失敗（其中一個先補了測試）。

`tests/supersession.test.ts` 原有「資料裡的循環」測試斷言取代者維持隱藏，那正是 M-1 的錯誤結果；改成循環不包含取代者的情況，仍驗證不會無限迴圈。

### 增量複審建議的修正（review-ed7a630）

| 發現 | 處理 | 證據 |
|---|---|---|
| S-1 | 已修：被自己的摘要剔除的決策，不再把摘要當成仍現行的另一則；提醒附日期與開頭文字。同一成因另有兩個出口一併修正：這種決策當取代者時改印 `--clear-superseded`；要改回被這種決策取代的筆記時，指令指向決策而不是摘要 | 單元測試修正前紅燈（actual `gitsum-sum_9`）；(Y) 段照印出的指令比對 |
| S-2 | 已補四個條件的斷言 | 分別改壞，測試都失敗 |
| N-1 | 已修：`-` 開頭的 id 放在 `--` 之後；補單引號與 `$()` 的測試 | (Z) 段執行印出的指令 |
| N-2、N-3 | 已整理：`standingFields` 移到 `envMs` 的註解之前，刪除兩處多餘邏輯 | 既有測試不變 |
| N-4 | 已修：恢復訊息改成「它先前的取代標記已解除」，各種原因都成立 | — |
| N-5 | 已補：部署用 skill 與 README 風險段寫明說明文字救不回來 | — |
| N-6 | 已在 README 的 TBD-5 註明是實作補充 | — |

修正後（2026-12-29）重跑全部檢查：35 支腳本、型別檢查、建置、文件與技能檔檢查都通過，`pnpm run test:unit` pass 168、fail 0。另在隔離副本補跑先前只由 CI 執行的兩項：Node 22.16.0 的建置、單元測試（pass 168、fail 0）與 `test-smoke.sh`；`release:package` 加 `test-no-clone-install.sh`，都通過。對這次的條件做 10 個變異，全部有測試失敗。

## 測試策略

| 驗收編號 | 層級 | 做法 |
|---|---|---|
| SCN-001～SCN-005 | 單元＋CLI | core 的標記結果用 `node:test`；結束碼與輸出在 `test-memory-attributes.sh` |
| SCN-006、SCN-007 | 單元＋CLI | 排序、門檻與排除條件用人工推導的小資料；輸出在 `tests/remember-hint.test.ts`，指令原樣執行在 `test-memory-attributes.sh` |
| SCN-008 | 單元 | 故障注入，斷言筆記存在且沒有提示欄位 |
| SCN-009 | 觀測 | 維護者機器對資料庫副本重跑，記錄命令、日期、彙總數字與對照組；CI 不跑 |
| SCN-010 | 單元＋HTTP | 鏈狀資料的則數；沒有標記時與步驟 1 的基準相同 |
| SCN-011、SCN-012 | 單元＋CLI | 三層鏈、自我取代、取代者已刪除、無關係、id 不存在 |

## 檢查清單

- [x] 所有 Scenario 已核准（2026-12-29）
- [x] 改 symbol 前跑 GitNexus impact；`rememberNote` 為 HIGH，已於 2026-12-29 建立本 issue 時告知使用者
- [x] 不加 migration、不新增依賴、不改既有命令名與旗標語意
- [x] 沒有取代標記時，recall 輸出不變
- [x] 常青文件與 `.zh-TW.md` 同步
- [x] 版控文件沒有外部專案名稱與記憶原文
