# Issue 52 實作計畫

風險與首要驗證見 [README](./README.md#風險與首要驗證)。全部 Scenario 已於 2026-12-16 核准。

## 設計方案

- **migration**：在 `src/core/db/schema.ts` 新增一筆 migration，為 `recall_telemetry` 加兩個可為 NULL 的 TEXT 欄位，寫法與 `recall_telemetry_add_query_text` 相同，先查 `PRAGMA table_info` 再 `ALTER TABLE`。`logRecallTelemetry` 裡的 `CREATE TABLE IF NOT EXISTS` 也補上這兩欄。
  - `hit_refs`：召回時寫入，JSON 陣列 `[{"id": "...", "vector_only": true}]`，順序與回傳給呼叫端的命中相同。`vector_only` 只在命中沒有 `relevance`（只靠語意索引找到，見 issue-9）時為 true。
  - `outcome_hits`：回報時寫入，JSON 陣列 `[{"id": "...", "score": 0.9}]`。同一個 recall_id 再回報時覆寫，與 `utility_score` 相同。沒帶 hits 的回報不寫，維持 NULL。
- **召回寫入**：`logRecallTelemetry` 的 input 加選用的 `hits`。寫法和 query_text 一樣，用 INSERT 之後另一句 UPDATE，所以沒有這個欄位的舊呼叫路徑不會出錯。`recall()` 傳入的是已經 collapse 過、要回傳給呼叫端的 `hits`。寫入仍在原本的 try/catch 裡；回傳內容不因此改變。
- **回報寫入**：`recordRecallOutcome` 在原本的 UPDATE 之後，有 hits 時另外寫 `outcome_hits`。`memory_utility` 的累加邏輯不動。
- **報告**：在 `src/core/db/telemetry.ts` 新增純讀的查詢，透過 `MemoriaCore.recallEffectiveness({ window })` 回傳 `MemoriaResult`。內容如下：
  - 樣本：期間內的召回數、有 `hit_refs` 的召回數、沒有 `hit_refs` 的舊紀錄數、有 explicit 分數的召回數、有 `outcome_hits` 的召回數。
  - 語意貢獻：`outcome_hits` 中分數 ≥ 0.5 的命中數，其中 `hit_refs` 標為 `vector_only` 的筆數與比例。
  - 來源組成：依來源分組，列出回傳次數、被指名有用的次數與有用率；另列 `utility_score = 0` 的召回回傳的命中來源分布。
  - 歷來覆蓋：不限期間，依 `memory_utility` 算各來源曾被評為有用（explicit 平均 ≥ 0.5）的記憶數。分母是同一來源可召回的記憶數，以 `recall_fts` 的列計算。
  - 分母為 0 的項目回傳 `null`，CLI 印成「資料不足」。
- **來源分類**：在報告時依 id 判斷，不在召回時查表，避免拖慢召回。
  - `note-`／`noteev-` 歸為手寫筆記，成對的兩筆以 `noteFingerprintOf` 合成一筆。
  - `gitsum-{summary}` 與 `gitdec-{summary}-{n}` 歸為 git，類型以 `git_summaries.summary_type` 查得；摘要已不存在時歸為 git 的 unknown。
  - 其他都歸為「其他」，包括匯入的 session 與 skill。
- **有用門檻**：`USEFUL_SCORE = 0.5`，寫成常數。
- **CLI**：`stats --effectiveness` 與 `--zero-utility` 同層，共用 `--window`（預設 P30D）與 `--json`。兩個旗標同時給時報錯。不加旗標的 `stats` 輸出不變。
- 不新增 HTTP 端點，`/v1/stats` 的回應也不變。

## 使用方式對照

| 項目 | 變更前 | 變更後 |
|------|--------|--------|
| 有用的命中是不是只靠語意找到 | 查不到 | `stats --effectiveness` 的語意貢獻段 |
| 零分召回回傳了哪些來源 | 查不到 | `stats --effectiveness` 的來源組成段 |
| 各來源曾被評為有用的比例 | 手寫 SQL 連 `memory_utility` | `stats --effectiveness` 的歷來覆蓋段 |
| `recall`、`feedback`、`stats` 的既有輸出 | — | 不變 |

## 實作步驟

1. ✅ **基準（SCN-001、SCN-002、SCN-006、SCN-007 的回歸前提）** — 在 `tests/` 新增 characterization test。固定的隔離資料根（含手寫筆記、git 促升記憶與一般 session），以 stub provider 跑 keyword 與 vector 兩種模式的 recall，斷言 JSON 輸出（去掉 `recall_id`、`latency_ms`、`meta.timestamp` 與隨時間衰減的 `score`）等於存檔的字面值；feedback 帶 hits 後，`memory_utility` 的列等於手算值。相依：無。
   - 完成判準：在未修改的程式碼上通過，且連跑 3 次結果相同。
   - 已知：GitNexus impact（2026-12-16，upstream）`logRecallTelemetry` 為 HIGH，影響 recall、createServer、createUiRouter、verifyVectorReadiness 共 4 個流程；`recordRecallOutcome` 為 LOW；`queryStats` 為 LOW。HIGH 已在建立本 issue 時告知使用者。
   - 完成證據：✅ 2026-12-16。`tests/recall-telemetry.test.ts` 的 baseline 區塊有 3 個測試：keyword recall、vector recall（含一筆語意獨有命中）、feedback 對 `memory_utility` 與 `recall_telemetry` 的寫入。期望值是未修改程式碼的實際輸出，寫成字面值；比較的是 JSON 序列化後的結果，也就是 CLI `--json` 與 HTTP 實際送出的內容。語意召回用測試自建的假 helper（`MEMORIA_VECTOR_RECALL_CMD`），固定回傳一筆關鍵字查不到的決策，所以不需要 helper 的依賴，結果也固定。在未修改的程式碼上執行 `node --import tsx --test tests/recall-telemetry.test.ts` 連跑 3 次都是 pass 3、fail 0；`pnpm run check` 通過；`pnpm run test:unit` 為 76 pass、0 fail。
2. ✅ **SCN-007：migration** — 先在 `scripts/test-migrations.sh` 斷言新欄位存在、舊列的分數讀得到，取得紅燈，再加 migration。相依：步驟 1。
   - 完成判準：`test-migrations.sh` 綠燈；步驟 1 的測試仍綠燈；不加旗標的 `stats --json` 在變更前後相同。
   - 完成證據：✅ 2026-12-16。`test-migrations.sh` 新增 issue-52 SCN-007 段落，做法同 issue-32：同一份資料做成兩個 home。一份刪掉 `hit_refs`、`outcome_hits` 與 migration 19 的紀錄後再開啟，另一份不動。斷言三件事：升級後兩欄都在、migration 19 有紀錄、舊列的新欄位為 NULL；兩筆召回紀錄（其中一筆分數 0.8）升級前後逐列相同；`stats --json` 的 data 與未降級的副本相同。紅燈：加 migration 前，這段報「升級後 recall_telemetry 沒有 hit_refs 欄位」並以 exit 1 結束。第一次的紅燈是查詢不存在欄位的 SQL 錯誤，不是目標行為，所以把欄位檢查移到查詢之前，重跑後才得到上述訊息。綠燈：`schema.ts` 新增 migration 19 `recall_telemetry_add_hit_refs`，新資料庫的基本 DDL 與 `logRecallTelemetry` 的 `CREATE TABLE IF NOT EXISTS` 也補上兩欄；`test-migrations.sh` 全段通過（exit 0），步驟 1 的測試 pass 3。另外拿 main 的 `cli`（dist 建於 2026-12-12，晚於 stats 與 telemetry 最後一次修改的 2026-12-04）與本分支，對同一份資料（sync 範例 session、一則筆記、一次召回與回報）各跑一次 `stats --json`，data 逐位元組相同（576 bytes）。`pnpm run check` 通過。
3. ✅ **SCN-001、SCN-006：召回寫入命中組成** — 先寫斷言取得紅燈：vector 模式召回後 `hit_refs` 的 id 與 `vector_only` 等於預期字面值。再實作寫入。故障注入：讓寫入 `hit_refs` 拋錯，斷言 recall 仍回傳與基準相同的命中。相依：步驟 2。
   - 完成判準：斷言綠燈；步驟 1 的 recall 基準不變；`test-vector-recall.sh` 全綠。
   - 完成證據：✅ 2026-12-17。GitNexus impact（upstream）重跑結果同步驟 1：`logRecallTelemetry` HIGH，直接呼叫端只有 `recall`，往上另有 `searchMemories`、`fileQuery`，它們走同一條路徑一起寫入；`recordRecallOutcome` LOW。
     - 紅燈：`tests/recall-telemetry.test.ts` 新增 SCN-001 三個測試（vector 召回依序列出兩筆、語意獨有那筆 `vector_only: true`；keyword 召回全為 false；零命中寫 `[]`），在未實作時三個都因 `hit_refs` 為 NULL 失敗（pass 4、fail 3）。
     - 綠燈：`logRecallTelemetry` 的 input 加選用的 `hits`，在 query_text 之後另一句 UPDATE 寫入，並有自己的 try/catch；`recall()` 傳入回傳給呼叫端的 `hits`，`vectorOnly` 取「沒有 `relevance`」，略過查詢（skipped）的路徑傳 `[]`，讓「沒有 `hit_refs`」只代表變更前的舊紀錄。`rrfFuse` 對兩路都找到的命中保留關鍵字那列，所以這種命中有 `relevance`，不會被標為語意獨有。整個測試檔 pass 7、fail 0，步驟 1 的基準不變。
     - SCN-006：測試在資料表上建 trigger，讓任何寫入 `hit_refs` 的 UPDATE 都 RAISE，斷言 recall 回傳與基準相同、`recall_id` 仍在且那一列存在。反證：暫時拿掉內層 try/catch，命中仍由外層 catch 回傳，但 `recall_id` 遺失，這個測試失敗（pass 6、fail 1）；還原後 pass 7。所以內層 catch 是為了保住 `recall_id`，讓後續 feedback 仍找得到這次召回。
     - 整合：`test-vector-recall.sh` 在 issue-9 段之後，對同一次 HTTP vector 召回讀 DB，斷言 `hit_refs` 等於回傳順序、C 為語意獨有而 A 不是。第一次整支執行時，隨機挑到的埠 24288 被本機一個無關的 python 行程佔用，在 seed 階段就失敗；重跑整支 exit 0（`[vector] ok`）。`pnpm run check` 通過。
4. ✅ **SCN-002：回報寫入指名的命中** — 先寫斷言取得紅燈，再實作。相依：步驟 2。
   - 完成判準：`outcome_hits` 等於預期；步驟 1 的 `memory_utility` 基準不變；沒帶 hits 的回報維持 NULL。
   - 完成證據：✅ 2026-12-17。
     - 紅燈：新增 SCN-002 三個測試（指名兩筆、分數 0.9；沒帶 hits 維持 NULL；再回報覆寫）。未實作時「指名兩筆」與「再回報覆寫」失敗，「沒帶 hits」因欄位本來就是 NULL 而通過（pass 8、fail 2）。
     - 綠燈：`recordRecallOutcome` 在原本的 UPDATE 之後另一句 UPDATE 寫 `outcome_hits`，只收 id 與分數有效的命中（與 `memory_utility` 的累加條件相同），分數同樣夾在 0 到 1。每次回報都重寫這一欄，沒指名命中時寫 NULL，所以它永遠對應目前的 `utility_score`；這比「沒帶 hits 就不動」多了一個情況：先指名、再不帶 hits 回報時會清成 NULL，測試有斷言。寫入有自己的 try/catch，失敗不影響 feedback。pass 10、fail 0；步驟 1 的 `memory_utility` 基準不變；`pnpm run check` 通過。
     - 呼叫端：CLI `feedback`、HTTP `/v1/recall/:id/outcome` 與 SDK 都經過 core 的同一個方法。adapter 的 utility-shadow 會以 `signal: 'reuse'` 帶 hits 回報，也會寫入 `outcome_hits`，所以步驟 5 的報告只計 `outcome_kind = 'explicit'` 的列。
5. ✅ **SCN-003、SCN-004、SCN-005：效益報告** — 建一份人工推導過答案的 fixture，例如 3 次召回、7 筆命中、2 筆語意獨有、其中 1 筆被指名有用，預期值直接寫成字面值，不用報告程式的算法重算。先寫報告查詢的單元測試取得紅燈，再實作 core 方法與 `stats --effectiveness`。CLI 的人讀與 `--json` 輸出在 `test-cli-memory.sh` 斷言。相依：步驟 3、4。
   - 完成判準：三個 Scenario 的斷言綠燈；含舊紀錄（沒有 `hit_refs`）與分母為 0 的情況；兩個旗標同時給時報錯。
   - 完成證據：✅ 2026-12-17。
     - 與核准字面的差異：SCN-004 列了「git 的 merge／release／commit_range／branch／tag」，但 `git_summaries.summary_type` 只有 `commit_range`、`branch`、`merge`、`release` 四種（`GitSummaryType`），tag 產生的摘要類型是 `release`。報告照實際類型分組，另加 `git:unknown`（摘要已不存在），只在有資料時列出。分組結果與核准的意圖相同，只是沒有獨立的 tag 組。
     - 報告的定義（寫在 `RecallEffectivenessData` 的註解）：略過查詢（skipped）不算召回；沒有 `hit_refs` 的列算舊紀錄，不進任何數字；有用率的分母是「explicit 回報過的召回」裡回傳的次數，未回報的召回不稀釋有用率；只計 `outcome_kind = 'explicit'`；指名了該次召回沒回傳的記憶另計 `named_not_returned`，不算有用；手寫筆記的 `note-`／`noteev-` 在回傳、指名與歷來覆蓋都以指紋合成一筆，歷來覆蓋把兩半的 explicit 累計相加後再平均。
     - 紅燈：`tests/recall-effectiveness.test.ts` 用直接寫入的 fixture：兩則筆記、一個 merge 摘要（session＋一筆決策）、一個 release 摘要、一個匯入的 session，九列召回紀錄 R1～R9（含 skipped、超出期間、舊紀錄、reuse 回報、指名未回傳、摘要已刪除、同一則筆記兩半都被指名）。每個期望值逐列手算後寫成字面值，推導寫在測試註解。未實作時三個測試都因 `core.recallEffectiveness is not a function` 失敗（pass 0、fail 3）。
     - 綠燈：`telemetry.ts` 新增 `queryRecallEffectiveness`（唯讀連線），`MemoriaCore.recallEffectiveness({ window })` 回傳 `MemoriaResult`，型別 `RecallEffectivenessData`、`EffectivenessSource` 由 core barrel 匯出。第一次執行即 pass 3、fail 0。
     - CLI：`stats --effectiveness`，與 `--zero-utility` 共用 `--window`（預設 P30D）與 `--json`；兩個旗標同時給時報錯並指出兩個旗標名稱；`--window` 格式錯誤時報錯。分母為 0 的比率印「資料不足」。`test-cli-memory.sh` 新增段落 R：空資料根時語意貢獻印資料不足、整份輸出沒有百分比；兩次 keyword 召回（一次 0.9 並指名、一次 0 分）後，JSON 的樣本、語意貢獻、note 來源、零分召回與歷來覆蓋等於手算值，人讀輸出含五行指定文字；兩個旗標同時給與 `--window 30` 都失敗。這一段是在 core 與 CLI 實作之後才寫的，紅燈來自上面的單元測試，CLI 層沒有獨立的紅燈。第一次執行時查詢「SQLite」只有一個詞，被 adaptive gate 略過，前提斷言擋下；改用「資料庫改用 SQLite」後整支 exit 0。
     - 真實資料的檢查：把本機 `sessions.db` 複製到 scratchpad 後跑報告，0.1 秒完成。期間內 175 次召回都是舊紀錄（本機裝的仍是 main 版），歷來覆蓋為 note 99／584、git:merge 46／1326、git:release 18／314、git:commit_range 15／246、git:branch 1／10，手寫筆記 584 筆與建立 issue 時的分析一致。
     - `pnpm run check` 通過。
6. ✅ **回歸與常青文件** — 跑 CI Parity Checklist 的靜態檢查與 core、adapters、http-mcp 組，本機依地雷 M-4 清掉 `LIBSQL_URL` 等變數。更新文件：`docs/CLI.md`、`docs/CLI.zh-TW.md`（新旗標）；`docs/OPERATIONS.md`（migration 與兩個新欄位）；`docs/agents/architecture.md`（遙測記錄的內容）；`AGENTS.md`（MemoriaCore API 清單加 `recallEffectiveness`）。相依：步驟 2 到 5。
   - 完成判準：上述測試全綠；文件與實作一致；commit 前跑 `detect_changes`，只影響預期的 symbol。
   - 完成證據：✅ 2026-12-17。
     - 回歸：以 `unset LIBSQL_URL MEMORIA_EMBED_PROVIDER MEMORIA_VECTOR_TIMEOUT_MS MEMORIA_VECTOR_RECALL_CMD MEMORIA_HOME MEMORIA_DB_PATH MEMORIA_SESSIONS_PATH MEMORIA_CONFIG_PATH`（地雷 M-4）依序執行靜態檢查 `check`、`build`、`node dist/cli.mjs --help`、`test:unit`（tests 86、pass 86、fail 0；步驟 1 時為 76）、`bash -n install.sh`、`release:docs-check`，以及 core 組 10 支、adapters 組 5 支、http-mcp 組 5 支，全部 exit 0。執行時間 1 秒的幾支（memory-browser、ui-http、adapter-runtime、utility-shadow）逐一看過結尾，都印出 PASS 或 ok，不是提早跳過。wiki、repo 兩組沒有跑：本 issue 沒有動 wiki 與 git 掃描的程式，git 促升只在報告時以 id 讀取 `git_summaries`。
     - 文件：`docs/CLI.md`、`docs/CLI.zh-TW.md` 加 `stats --effectiveness` 一行；`docs/OPERATIONS.md` 在 `--zero-utility` 之後說明兩個新欄位、報告各段的定義、資料不足、與 `--zero-utility` 互斥、沒有 HTTP 端點，並記 migration 19，「Last verified」補上本 issue；`docs/agents/architecture.md` 的 UFL 段補上兩欄的寫入方式、失敗只丟組成不丟 `recall_id`、來源在報告時分類；`AGENTS.md` 的 MemoriaCore API 加 `recallEffectiveness`；`CHANGELOG.md` 的 Unreleased 加 Added 與 Compatibility 各一條。改完文件後重跑 `release:docs-check` 通過。
     - 審查後修正（2026-12-17，使用者選擇處理 review-4eaedb3 的 NICE TO HAVE 3 與 5）：`docs/OPERATIONS.md` 的 Sample 說明補一句，本機 UI 的記憶搜尋（每個 project 一次、`top_k` 50）與 `wiki file-query` 的召回也會記錄，會拉高召回次數與 `returned`，但不會被回報，所以不進 `returned_scored` 與任何比率；`SPEC.md` 的 `stats` 旗標清單補 `--effectiveness`。只改文件，`release:docs-check` 通過。NICE TO HAVE 2、4 不處理。
     - 變更範圍：GitNexus 在 worktree 內回 0 筆變更不能當證據（見本機記憶），改用 `git diff --stat main` 核對。`src/` 只動了 `cli/commands/stats.ts`、`core/db/schema.ts`、`core/db/telemetry.ts`、`core/memoria.ts`、`core/types.ts`，加上兩個 barrel（`core/index.ts`、`core/db/index.ts`）各改一行匯出，README 的「涉及檔案」沒列這兩個 barrel；`recall-vector.ts`、`db/git-promote.ts`、`skills/` 沒有變動。`/v1/telemetry/recall` 的 SELECT 沒有改，HTTP 回應不變。

## 測試策略

| 驗收編號 | 層級 | 做法 |
|---|---|---|
| SCN-001 | 整合 | `test-vector-recall.sh`（stub provider）讀 DB 斷言 `hit_refs`；單元測試覆蓋 `vector_only` 的判定 |
| SCN-002 | 單元 | `tests/` 呼叫 core 的 recall 與 feedback，讀 DB 斷言 |
| SCN-003、SCN-004、SCN-005 | 單元＋CLI | 報告查詢以人工推導的 fixture 做單元測試；CLI 輸出在 `test-cli-memory.sh` 斷言 |
| SCN-006 | 單元 | 故障注入，斷言 recall 回傳不變 |
| SCN-007 | 整合 | `test-migrations.sh` 用變更前的 DB |

步驟 1 的 characterization test 是 SCN-001、SCN-002、SCN-006、SCN-007「既有行為不變」的共同證據。

## 檢查清單

- [x] 所有 Scenario 已核准（2026-12-16）
- [x] 改 symbol 前跑 GitNexus impact，HIGH 已告知
- [x] 不新增依賴、不新增命令、不改 CLI 命令名
- [x] migration 只加欄位，舊 DB 可讀
- [x] recall、feedback 與不加旗標的 stats 輸出不變
- [x] 常青文件與 `.zh-TW.md` 同步
- [x] commit 前核對變更範圍（worktree 內以 `git diff --stat main` 代替 `detect_changes`）
