# Issue 46 實作計畫：以 `node:sqlite` 取代 `better-sqlite3`

> 本 issue 分級為 **Large**、風險為 **High**。[README.md](./README.md) 的 `TBD-1`～`TBD-4` 已定案，`SCN-001`～`SCN-004` 已核准（2026-12-04，SCN-003 修訂後重新核准）；下列 Phase／Task 為唯一任務來源。

## 風險與首要驗證

引用 [README.md](./README.md#風險與首要驗證)：**風險為 High**，首要驗證為 **Phase 1 相容性探測（Spike）**，在動到任何核心持久化程式碼前，先驗證全部 SQLite 契約與 `ExperimentalWarning` / `engines.node` 邊界。

## Phase 與 Task

> 2026-12-04 以 decompose 細化。SCN-001～004 均已核准（SCN-003 依 TBD-4 修訂後重新核准）。責任對應：SCN-001 → Task 1.2；SCN-004 → Task 3.2；SCN-002 → Task 3.6；SCN-003 → Task 4.1；Go／Hold 風險證據 → Task 1.3。其他 Task 只支援、不重複這些責任。所有命令都加 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME`。

## Phase 1 — 契約探測與 Go／Hold（首要風險驗證，不動產品程式）

### Task 1.1 — `better-sqlite3` API 用法清冊
- 產出與範圍：在 `technical-analysis.md` 新增一節，列出 `src/`、`scripts/`、`skills/memoria-memory-sync/scripts/` 每一種 `better-sqlite3` 用法、出現位置與 `node:sqlite` 對應寫法或缺口。至少涵蓋：
  - `.transaction()` 27 處（含 2 處 `.immediate()`），以及有沒有交易內再呼叫交易函式。better-sqlite3 會把巢狀交易轉成 savepoint，`node:sqlite` 沒有這層。
  - 建構選項 `readonly`、`fileMustExist`。`node:sqlite` 只有 `readOnly`，沒有 `fileMustExist`。
  - `db.open` 3 處：`node:sqlite` 的 `open` 是方法，連線狀態要看 `isOpen`。
  - `SQLITE_BUSY` 判斷 8 處，看的是錯誤的哪個欄位。
  - `@name` 具名參數與 `run()` 回傳的 `.changes`。
  - `Database.Database` 型別引用。
  - 測試腳本與 driver 的載入點。
- 相依：無
- 驗收編號：支援 SCN-001（決定 Task 1.2 的探測項目）
- 完成判準：清冊裡每一種用法都有對應寫法，或標成要由 Task 1.2 實測的缺口；附可重跑的盤點命令，重跑的處數和清冊一致。
- 驗證：文件類等價證據：盤點命令與輸出。不改變可觀察行為，不需要紅燈。
- 狀態：✅ 已完成
- 證據（2026-12-04）：[technical-analysis.md 第六節](./technical-analysis.md)。每列附盤點命令，以 `76cf7e0` 為準。與原盤點不同的地方有四項：
  - `SQLITE_BUSY` 依錯誤碼分支是 0 處，原本的 8 處都是註解與常數。
  - 測試腳本是 21 支、64 行，不是 15 處。
  - Memoria 沒有啟用 WAL。
  - 新增要探測的項目：`changes` 的型別，以及唯讀開啟 libSQL 向量庫。
  
  巢狀交易用 [`probe/nest-hook.mjs`](./probe/nest-hook.mjs) 在 CI 五組 32 支腳本下做執行期偵測：32 支全部通過，3588 次交易呼叫中巢狀 0 次，27 個交易函式全部被走到。反向自檢在交易裡呼叫交易函式，記錄為 `NESTED`。

### Task 1.2 — 可重跑的相容性探測腳本與報告
- 產出與範圍：`docs/issues/issue-46/probe/` 放探測腳本（只用 `node:sqlite` 與 Node 內建模組，不 import `src/`）與輸出紀錄。每一項印出 PASS 或 FAIL：
  1. FTS5 `trigram` 與 `bm25()`。
  2. WAL。
  3. `busy_timeout = 5000` 加 `BEGIN IMMEDIATE`，兩個程序競爭時第二個會等待，等不到才收到 busy 錯誤。
  4. null-prototype row 經 `zod` 解析、`JSON.stringify` 與 `stableStringify` 後的結果和一般物件相同。
  5. 由 v1.41.x（better-sqlite3）建立的 `sessions.db` 可以直接開啟並讀寫。
  6. `run().changes` 的型別：number 或 bigint。bigint 會讓 `=== 1` 恆為假。
  7. `@name` 具名參數的綁定。
  8. `readOnly` 加上檔案存在檢查，取代 `fileMustExist`。
  9. 以 `readOnly` 開啟 libSQL 建立的向量庫（用副本），`COUNT(*) ... NOT INDEXED` 的結果和 better-sqlite3 相同；預設 journal 模式和 better-sqlite3 相同。savepoint 不需要探測：Task 1.1 實測沒有巢狀交易。
  10. `ExperimentalWarning`：在 esbuild 打包後的 ESM 入口，能不能在 `node:sqlite` 載入前只抑制 SQLite 的警告，其他警告照常輸出。另記警告文字與 Node 版本的對應。
  - Node 24 本機沒有，能取得就實測，否則列為限制。
- 相依：Task 1.1
- 驗收編號：SCN-001（責任）
- 完成判準：每一項都有可重跑命令與輸出。第 3、10 項附反向自檢：拿掉 `busy_timeout` 時第二個程序立即收到 busy 錯誤；不抑制時看得到 SQLite 警告；抑制後另一個 `process.emitWarning` 仍會輸出。反向自檢證明探測抓得到問題。
- 驗證：探測本身是外部行為證據，反向自檢取代紅燈（verification.md「觀測式驗收」的判準自檢）。
- 狀態：✅ 已完成
- 證據（2026-12-04）：[technical-analysis.md 第七節](./technical-analysis.md)；腳本與六個 Node 版本的輸出在 [`probe/`](./probe/)。
  - **SCN-001**：22.16.0、22.20.0、22.23.2、24.23.0 上 FTS5 `trigram` 與 `bm25()`、WAL、`busy_timeout` 加 `BEGIN IMMEDIATE` 雙程序、null-prototype row 全部 PASS。ExperimentalWarning 的狀態也記錄了：22.x 會印，延後載入加過濾可以只擋 SQLite 那一個，打包後同樣有效；24.x 不印。
  - **下限**：22.13～22.15 沒有 FTS5，舊資料庫無法寫入，TBD-1 修訂為 `>=22.16`，使用者已選定。
  - **反向自檢**：
    - `busy_timeout = 0` 時立即收到 `database is locked`。
    - 靜態 import 時過濾擋不住警告。
    - 另一個 `process.emitWarning` 仍會輸出。
    - 綁定鉤子故意綁 `undefined` 並多給鍵，記錄到 2 筆。
  - **驅動差異**：綁定 `undefined` 與具名參數的鍵，兩個驅動行為不同。全量測試下產品程式有 2 處綁定 `undefined`（`wiki.ts`），已排入 Task 3.1 由薄層保留原語意。

### Task 1.3 — Go／Hold 結論並回報使用者
- 產出與範圍：在 `technical-analysis.md` 寫結論，逐項對照 Task 1.2 的結果。依 TBD-2：
  - 全部通過為 Go，繼續 Phase 2～4。
  - 任一項不成立為 Hold，暫停遷移，退回方案 C（只做 Phase 2），並回報使用者。
- 相依：Task 1.2
- 驗收編號：風險證據（README「風險與首要驗證」的完成證據）
- 完成判準：結論逐項引用探測輸出；使用者已看過結論，Go 或 Hold 記入 Timeline。
- 驗證：文件類等價證據。
- 狀態：✅ 已完成
- 證據（2026-12-04）：[technical-analysis.md 第八節](./technical-analysis.md)逐項引用第七節的探測輸出，結論為 Go；使用者看過結論後選「Go（建議）」，記入 README Timeline。

## Phase 2 — 連線與交易薄層收斂（仍用 better-sqlite3，行為不變）

### Task 2.1 — 內部 `DbConnection` 型別與統一開啟入口
- 產出與範圍：
  - `src/core/db/connection.ts` 匯出內部型別 `DbConnection`，以及唯一的開啟函式：涵蓋一般、唯讀、檔案必須存在三種開法。
  - `schema.ts`、`verify.ts` 改用這個開啟函式。
  - 9 個型別引用檔改 import `DbConnection`。
  - 連線狀態判斷收斂成一個 helper，Phase 3 才改接 `isOpen`。
- 相依：Task 1.3 為 Go，或使用者選退回方案 C
- 驗收編號：支援 SCN-002
- 完成判準：`src/` 只剩 `connection.ts` import `better-sqlite3`；`pnpm run check`、`pnpm run build`、`pnpm run test:unit` 與 CI 五組腳本全綠。
- 驗證：不改變可觀察行為，用變更前後同一組綠燈作等價證據；diff 不含行為變更，review 會據此查核。
- 狀態：✅ 已完成
- 證據（2026-12-04）：分兩個提交。
  - **型別替換**（`2f28bfd`）：`connection.ts` 匯出 `type DbConnection = Database.Database`，9 個型別引用檔與 `schema.ts`、`verify.ts` 改用它。改動前後的 `dist/cli.mjs` 用 `cmp` 比對逐位元組相同，證實沒有執行期變化；`pnpm run test:unit` 與 `test-smoke.sh` 通過。
  - **統一開啟入口**：`openDb(dbPath, opts)` 是唯一建構連線的地方，連線池、`initDatabase`、`checkIntegrity` 都改用它；`checkIntegrity` 仍自開自關，不進連線池（issue-14）。連線狀態判斷收進 `isDbOpen()`，Phase 3 改看 `isOpen`。傳給驅動的參數與原本相同：`initDatabase` 原本只傳 `timeout`，現在多傳的 `readonly` 和 `fileMustExist` 都是 `false`，即 better-sqlite3 的預設值。
  - **完成判準**：`grep -rn "better-sqlite3'" src` 只剩 `connection.ts`，`grep -rnF "new Database(" src` 只剩 `openDb`。`pnpm run check`、`pnpm run build`、`pnpm run test:unit` 通過，CI 五組 32 支腳本全部 exit 0。改動前的同一組腳本在 `76cf7e0` 也全部 exit 0（Task 1.1、1.2 偵測時跑的）。
  - 影響分析：`withDb` 為 CRITICAL（58 個直接呼叫者）、`initDatabase` 為 CRITICAL、`checkIntegrity` 為 HIGH。已先告知使用者，並以型別替換與開啟入口分開提交、各自比對前後結果控管。

### Task 2.2 — `runTransaction` 收斂交易呼叫
- 產出與範圍：
  - 在 `connection.ts` 新增 `runTransaction(db, fn, mode = 'deferred')`，`mode` 為 `deferred` 或 `immediate`。巢狀呼叫的行為依 Task 1.1 的清冊保留。
  - 27 處 `.transaction()` 改用它。
  - 連線已在交易中時，`runTransaction` 拋出明確錯誤。Task 1.1 實測沒有巢狀交易，這個檢查讓測試沒走到的路徑在 Phase 2 就現形。
- 相依：Task 2.1
- 驗收編號：支援 SCN-002
- 完成判準：`src/` 在薄層以外沒有 `.transaction(`；同一組檢查全綠，含 `test-repo-sync.sh` 的跨程序租約與 `daily-race-driver.mts` 的併發測試。
- 驗證：不改變可觀察行為，用前後同組綠燈作等價證據。`tests/` 另加 `runTransaction` 的單元測試：錯誤時 rollback、immediate 模式、巢狀呼叫拋錯，Phase 3 換驅動時沿用。巢狀拋錯是新增的防線，先紅後綠。
- 狀態：✅ 已完成
- 證據（2026-12-04）：
  - **巢狀防線，先紅後綠**：`tests/connection.test.ts` 有 4 項：提交並回傳結果、拋錯時整筆回滾、鎖模式、巢狀被拒。
    - 先加入不含防線的 `runTransaction`（內部仍是 `db.transaction`），4 項中只有巢狀那項失敗（`Missing expected exception`）；better-sqlite3 會把巢狀交易靜默改成 savepoint，這是目標行為的真實紅燈。
    - 以 `db.inTransaction` 判斷並拋錯後，4 項全綠。
    - 變異檢查：暫時讓 `immediate` 也走 deferred，鎖模式那項會失敗，還原後通過。
  - **轉換**：27 處 `.transaction()` 全部改用 `runTransaction`。
    - 23 處「定義後立刻呼叫」以腳本依括號配對轉換，其中 2 處 `.immediate()` 改傳 `'immediate'`。
    - 4 處先存成變數、只呼叫一次的手動改寫：`memory-note`、`prune-export`、`recall`、`telemetry`。`telemetry` 原本傳參數的型別檢查，改成同型別的區域變數保留。
    - `grep -rn "\.transaction(\|\.immediate(" src` 只剩 `connection.ts` 的實作本身。
  - **完成判準**：
    - `pnpm run check`、`pnpm run build` 通過，`pnpm run test:unit` 16 項全綠。
    - CI 五組 32 支腳本全部 exit 0，輸出沒有 `already inside a transaction`；防線開著時全綠，代表測試走到的路徑上沒有巢狀交易。其中 `test-repo-sync.sh` 涵蓋跨程序租約，`test-cli-memory.sh` 涵蓋 Daily 併發。
  - 影響分析：`tryAcquireSyncLease` 為 HIGH、`runMigrations` 為 CRITICAL，已先告知使用者並取得同意。

## Phase 3 — 切換到 `node:sqlite`、移除依賴、遷移腳本

### Task 3.1 — 薄層改接 `node:sqlite`
- 產出與範圍：`connection.ts` 改用 `DatabaseSync`。
  - 連線狀態改看 `isOpen`。
  - `fileMustExist` 改成開啟前檢查檔案存在。
  - `runTransaction` 改以 `BEGIN` 或 `BEGIN IMMEDIATE` 加 `COMMIT`／`ROLLBACK` 實作，巢狀呼叫依 Task 1.2 的結論處理。
  - 綁定語意維持 better-sqlite3 的行為（Task 1.2，technical-analysis.md 第七節）：
    - `undefined` 轉成 `null`。
    - statement 開啟 `setAllowUnknownNamedParameters(true)`。
    - 具名參數缺鍵時拋錯。
  - `node:sqlite` 以 `process.getBuiltinModule('node:sqlite')` 在第一次開連線時才載入，不寫靜態 import，讓 Task 3.2 的警告過濾來得及先裝上。
  - `run().changes` 在 22.16 以上是 number，不需轉換。
  - `scripts/build.mjs` 拿掉 `external: ['better-sqlite3']`。
- 相依：Task 2.2
- 驗收編號：支援 SCN-002
- 完成判準：
  - `tests/` 的連線池測試先紅後綠：關閉池中的連線後再取，應得到新連線。照搬 `!db.open` 時紅，改看 `isOpen` 後綠。
  - Task 2.2 的 `runTransaction` 單元測試在新驅動下全綠。
  - `tests/` 的綁定語意測試先紅後綠：照搬驅動時，綁定 `undefined` 拋錯、多給的鍵拋錯、缺鍵靜默寫入 NULL；改完後依序變成寫入 NULL、忽略多給的鍵、缺鍵拋錯。
  - `pnpm run check`、`pnpm run build`、`bash scripts/test-smoke.sh` 通過。
- 驗證：外層全量回歸由 Task 3.6 負責；這一層用單元測試的紅綠燈。
- 狀態：✅ 已完成
- 證據（2026-12-04，本機 Node 22.20.0）：
  - **連線層**：`connection.ts` 改以 `DatabaseSync` 實作，對 DB 模組只露出 `DbConnection`／`DbStatement` 介面（`prepare`、`exec`、`close`、`isOpen`、`isTransaction`，statement 只有 `run`、`get`、`all`）。呼叫端實際只用到這些成員，`pnpm run check` 0 錯誤，DB 模組不需改動。
  - **綁定語意先紅後綠**：`tests/connection.test.ts` 新增 5 項綁定測試。
    - 照搬驅動（直接用 `DatabaseSync`、不包綁定）時 4 項失敗：位置與具名的 `undefined` 都拋 `Provided value cannot be bound to SQLite parameter 2.`、多給的鍵拋 `Unknown named parameter 'unused'`、缺鍵沒有拋錯（`Missing expected exception.`）。
    - 包上綁定處理後全綠：`undefined` 寫入 NULL、`setAllowUnknownNamedParameters(true)`、依 `sourceSQL` 解析的具名參數缺鍵時拋 `RangeError`。`run().changes` 一律轉成 number。
  - **連線池先紅後綠**：新增 3 項連線池測試。「關閉池中的連線後再取應得到新連線」在 `isDbOpen` 照搬看 `open`（node:sqlite 的 `open` 是方法，永遠為真）時失敗，改看 `isOpen` 後通過。
  - **交易**：`runTransaction` 改以 `BEGIN`／`BEGIN IMMEDIATE` 加 `COMMIT`／`ROLLBACK` 實作；Task 2.2 的 4 項測試在新驅動下全綠，巢狀依 Task 1.2 結論維持拋錯。
  - **延遲載入**：`node:sqlite` 只以 `process.getBuiltinModule('node:sqlite')` 在第一次開連線時載入，`dist/cli.mjs` 中沒有靜態 import（唯一出現處是 `sqlite ??= process.getBuiltinModule("node:sqlite")`）。
  - **`fileMustExist`**：唯讀開啟不存在的檔案本來就會失敗；讀寫開啟時先檢查檔案存在。連線池測試涵蓋唯讀情況。
  - **打包**：`scripts/build.mjs` 拿掉 `external: ['better-sqlite3']`，`dist/cli.mjs` 不含 `better-sqlite3` 字樣，`node dist/cli.mjs --help` 正常。esbuild 的 `target: 'node18'` 留給 Task 3.5 隨版本門檻一起改。
  - **完成判準**：`pnpm run check`、`pnpm run build` 通過；`pnpm run test:unit` 24 項全綠；`bash scripts/test-smoke.sh` 通過（stderr 有 SQLite ExperimentalWarning，由 Task 3.2 處理）。
  - **提前跑 32 支腳本**（全量回歸仍由 Task 3.6 負責），27 支通過、5 支失敗：
    - `test-cli-memory`、`test-migrations`、`test-bootstrap`、`test-repo-edge`：都是 SQLite ExperimentalWarning 混進被解析的 JSON（bootstrap 把警告兩行當成兩個失敗的 step）。以 `NODE_NO_WARNINGS=1` 診斷重跑後 4 支都通過。這是 Task 3.2 的紅燈基準。
    - `test-vector-recall`：SCN-002（issue-35）`vector_hits` 預期 2、實際 1。新驅動 14 次失敗 2 次，better-sqlite3（b6ff0f4）10 次 0 次。以測試的暫時副本在失敗當下傾印：同一個向量庫上 helper 直接查詢也只回其中一則筆記的 2 列，緊接著再用 CLI 查詢又拿到兩則。結論：libSQL 近似索引對同一查詢的回傳不穩定，測試的前提檢查只驗了 helper 的其中一次呼叫；helper 是獨立行程，不經過 Memoria 的 SQLite 驅動，與本 issue 無關。已知限制，不在本 issue 修。

### Task 3.2 — CLI 入口只抑制 SQLite 的 ExperimentalWarning
- 產出與範圍：依 Task 1.2 第 10 項的結論，在 `src/cli.ts`（打包後的 `dist/cli.mjs`）載入 `node:sqlite` 之前，只過濾 SQLite 的實驗性警告。腳本加 stderr 斷言。
- 相依：Task 3.1
- 驗收編號：SCN-004（責任）
- 完成判準：
  - 紅燈：Task 3.1 之後、這個 Task 之前，`memoria recall --json`、`memoria brief`、`memoria repo status --json` 的 stderr 出現 SQLite 警告，斷言失敗。
  - 綠燈：三個命令的 stdout 可解析（brief 為預期文字），stderr 不含 SQLite 警告。
  - 同一次執行用 `NODE_OPTIONS` 或測試鉤子觸發另一個警告，stderr 仍然看得到它。
- 驗證：CLI 外層測試涵蓋整個可觀察行為，單迴圈合併：過濾邏輯只有這一個出口，沒有另一層保障需要分開驗。
- 狀態：✅ 已完成
- 證據（2026-12-08，本機 Node 22.20.0）：
  - **位置調整**：過濾裝在 `src/core/db/connection.ts` 第一次載入 `node:sqlite` 的前一刻（`loadSqlite()`），不寫在 `src/cli.ts`。效果相同（載入前就裝好，Task 1.2 第 10 項的延後載入條件成立），另外涵蓋 `serve` 與直接引用 core 的程式。只丟掉訊息含 `SQLite` 的 `ExperimentalWarning`，其他警告照常交給原本的 `process.emitWarning`。
  - **測試**：`scripts/test-smoke.sh` 新增「SQLite ExperimentalWarning is filtered, other warnings are not」一段，對 `recall --json`、`brief --global --stdout`、`repo status warn46 --json` 各檢查三件事：stdout 可解析（brief 含 `Memoria Brief`）、stderr 不含 `ExperimentalWarning: SQLite`、`NODE_OPTIONS=--import` 掛在 `beforeExit` 的 `Issue46OtherWarning` 出現在 stderr。
    - 另一個警告刻意在資料庫打開之後才發出：在過濾器裝上前發出的警告，即使過濾器吞掉全部警告也照樣看得到，會是假綠。
    - 反向自檢：先確認這個 Node 載入 `node:sqlite` 會印警告才執行；Node 24 起不印，這段跳過並註明。
  - **紅燈**：加過濾前，smoke 失敗於 `✗ recall --json: stderr carries the SQLite ExperimentalWarning`；同一次輸出也看得到 `Issue46OtherWarning`，證明檢查機制可靠。
  - **綠燈**：加過濾後 smoke 通過，整份輸出沒有任何 SQLite 警告。
  - **變異檢查**：把過濾條件改成吞掉全部警告，smoke 失敗於 `✗ recall --json: a non-SQLite warning no longer reaches stderr`；還原後通過。
  - **回歸**：`pnpm run check`、`pnpm run build` 通過，`pnpm run test:unit` 24 項全綠；CI 五組 32 支腳本全部通過，輸出中沒有任何 `ExperimentalWarning: SQLite`。Task 3.1 時因警告混進 JSON 而失敗的 `test-cli-memory`、`test-migrations`、`test-bootstrap`、`test-repo-edge` 都已通過。

### Task 3.3 — 測試腳本與 driver 改用 `node:sqlite`
- 產出與範圍：21 支測試腳本與 driver 裡載入 `better-sqlite3` 的 64 行（清冊見 technical-analysis.md 第六節，含 `$BSQ` 路徑變數），改用 `node:sqlite`，可以抽成共用 helper。
- 相依：Task 3.1
- 驗收編號：支援 SCN-002
- 完成判準：`grep -rn better-sqlite3 scripts/` 只剩發行與打包相關的說明。每支被改的腳本在新驅動下通過；每支抽一條改過的斷言故意改壞，確認仍會失敗。
- 驗證：測試碼遷移不改變產品行為；以「改壞會紅」確認斷言仍有效，避免假綠燈。
- 狀態：✅ 已完成
- 證據（2026-12-08，本機 Node 22.20.0）：
  - **共用 helper**：新增 `scripts/lib/sqlite.cjs`。它先裝上與 core 相同的 SQLite 警告過濾，再匯出和 better-sqlite3 同形狀的建構式：`new Database(path, { readonly })` 回傳 `DatabaseSync`。`scripts/` 不在 `package.json` 的 `files` 內，不會隨套件發布。
  - **轉換**（17 支測試腳本與 4 個 `.mts`，共 21 個檔案）：
    - `BSQ="$ROOT_DIR/node_modules/better-sqlite3"` 與寫死的 `node_modules` 路徑改指 helper。
    - 原本依工作目錄解析的裸 `require('better-sqlite3')` 一律改成以 `$ROOT_DIR` 組出的絕對路徑：雙引號字串直接展開，`test-setup-onboarding.sh` 的單引號字串以斷開引號接上，`test-smoke.sh` 的引號 heredoc 改由參數傳入。
    - 4 個 driver 改成 `import Database from './lib/sqlite.cjs'`。
    - 5 處 `.raw().get()`（只取第一欄）改成 `.get()` 後取 `Object.values(row)[0]`。
    - `memory-browser-driver.mts`、`ui-browser-fixture.mts` 的 `.transaction(fn)()` 改成 `BEGIN`／`COMMIT`。這兩支只是建立測試資料，出錯時行程直接結束，不需要 ROLLBACK。
  - **`grep -rn better-sqlite3 scripts/`**：只剩 `package-release-artifacts.sh`（打包，Task 3.5 處理）、`test-http-api.sh` 一行描述當年回歸的歷史註解，以及 helper 本身說明它模仿 better-sqlite3 建構式的註解。
  - **新驅動下通過**：CI 五組 32 支腳本全部 exit 0，輸出沒有任何 `ExperimentalWarning: SQLite`；`pnpm run check` 0 錯誤。手動 QA 用的 `ui-browser-fixture.mts`（CI 不跑）單獨啟動後，`/v1/memories` 正常回傳，分頁範例資料都已寫入。
  - **改壞會紅**：21 個檔案都經過同一個 helper，因此在 helper 層做兩種變異，取代逐支手改一條斷言（更嚴格：涵蓋每支腳本所有經過 helper 的斷言）。暫時改動，跑完已還原並以 `cmp` 確認。
    - 讀取變異：`get()` 回 `undefined`、`all()` 回 `[]`。
    - 寫入變異：`run()`、`exec()` 不做任何事。
    - 用到 helper 的 19 支腳本（含使用 3 個 driver 的 `test-cli-memory`、`test-memory-browser`、`test-ui-http`）每支至少在一種變異下失敗，兩種都通過的為 0 支。`test-ui-http` 只在寫入變異下失敗，符合它只用 helper 寫入測試資料的用法。

### Task 3.4 — 技能腳本改用 `node:sqlite`（TBD-4）
- 產出與範圍：`skills/memoria-memory-sync/scripts/build-mcp-bridge-payload.mjs` 與 `update-mcp-sync-state.mjs` 改用 `node:sqlite`，唯讀開啟改用 `readOnly`，並套用 Task 3.2 的警告過濾。過濾邏輯要能讓兩支腳本直接使用，不經過 `dist/cli.mjs`。
- 相依：Task 3.2
- 驗收編號：支援 SCN-003
- 完成判準：
  - 紅燈：在解析不到 `better-sqlite3` 的環境執行兩支腳本，載入失敗。
  - 綠燈：改完後在同一環境產出 payload、推進同步游標，stderr 不含 SQLite 警告。
  - `test-repo-promotion.sh` 的既有呼叫通過。
- 驗證：腳本層外部行為測試，單迴圈：腳本沒有獨立的單元層。
- 狀態：✅ 已完成
- 證據（2026-12-08，本機 Node 22.20.0）：
  - **實作**：新增同目錄的共用模組 `skills/memoria-memory-sync/scripts/sqlite.mjs`。它先裝上與 core 相同的警告過濾，再以 `process.getBuiltinModule('node:sqlite')` 載入，匯出 `openDatabase(path, { readonly })`。兩支腳本改 import 它，唯讀開啟改用 `readOnly`；`update-mcp-sync-state.mjs` 的 `db.transaction()` 改成 `BEGIN`／`COMMIT`，出錯時 `ROLLBACK`。
    - 抽成共用模組而不是各寫一份：兩支腳本在安裝目錄的 `skills/memoria-memory-sync/scripts/` 原地執行（`setup-plan.ts`、`doctor.ts` 都指向這個路徑），`package.json` 的 `files` 也整個目錄一起發布，不會被個別複製。
    - 兩支腳本只綁定位置參數，值都有定義，不受 node:sqlite 綁定差異（technical-analysis.md 第七節）影響。
  - **測試**：`scripts/test-mcp-e2e.sh` 新增「skill scripts run without better-sqlite3 (issue-46)」一段。
    - 把兩支腳本與 `sqlite.mjs` 複製到上層沒有 `node_modules` 的隔離目錄，先確認那裡解析不到 `better-sqlite3`（前提檢查）。
    - 對同一個資料根以 `--payload-mode full` 產出 payload，再推進游標。斷言：payload 有 entities、`memory_sync_state` 的游標等於 payload 的 `cursor_after`、兩支腳本的 stderr 都不含 `ExperimentalWarning: SQLite`。
  - **紅燈**：改動前，這段失敗於 `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'better-sqlite3' imported from …/iso46/skill/scripts/build-mcp-bridge-payload.mjs`。
  - **綠燈**：改動後 `test-mcp-e2e.sh` 通過。
  - **變異檢查**（暫時改動，已還原並以 `cmp` 確認）：
    - 拿掉 `sqlite.mjs` 的過濾：失敗於 `✗ a skill script printed the SQLite ExperimentalWarning`。
    - 只改壞隔離目錄那份 `update-mcp-sync-state.mjs`、讓它不寫游標：失敗於 `sync cursor not advanced: undefined vs …`。改壞原地那份則會先被既有的增量檢查抓到（`Expected second payload to be incremental no-op`），所以另外只改隔離那份，確認新斷言本身有作用。
  - **既有呼叫**：`test-repo-promotion.sh` 通過，輸出沒有 SQLite 警告。`pnpm run release:docs-check`、`node scripts/check-deployed-skill-sync.mjs` 通過。`check-delivery-parity.mjs` 需要打包出的 tarball，由 Task 3.5、4.1 執行。

### Task 3.5 — 移除依賴、調整版本門檻與打包
- 產出與範圍：
  - `package.json`：移除 `better-sqlite3` 與 `@types/better-sqlite3`，`engines.node` 改為 `>=22.16`，更新 lockfile。
  - `src/cli/preflight.ts` 與 `install.sh` 的版本檢查改為 22.16。
  - `scripts/package-release-artifacts.sh` 移除 `node_modules/better-sqlite3` 的搬運與檢查。
  - `Dockerfile` 移除編譯 native addon 的需求。
  - `.github/workflows/ci.yml` 的 `node18-smoke` 改成 Node 22.16 的最低版本 smoke。
- 相依：Task 3.1、3.3、3.4
- 驗收編號：支援 SCN-003
- 完成判準：
  - preflight 版本檢查先紅後綠：Node 20 的版本字串在改動前判 pass、改動後判 fail；22.15 判 fail、22.16 判 pass。
  - `install.sh` 對 Node 20 的拒絕訊息改為 22.16。
  - `pnpm install --frozen-lockfile`、`pnpm run check`、`pnpm run build`、`pnpm run release:package` 通過。
  - 打包內容與 `node_modules` 不含 `better-sqlite3`。
- 驗證：版本檢查用 `tests/` 單元測試；打包用腳本檢查與 tar 清單。
- 狀態：✅ 已完成
- 證據（2026-12-08，本機 Node 22.20.0，最低版本以下載的 Node 22.16.0 執行）：
  - **依賴**：`package.json` 移除 `better-sqlite3`、`@types/better-sqlite3`，`pnpm.onlyBuiltDependencies` 只剩 `esbuild`，`engines.node` 改為 `>=22.16`。`pnpm install` 後 `pnpm-lock.yaml` 只有刪除（281 行，better-sqlite3 與其原生編譯相關依賴），`node_modules` 不再有 `better-sqlite3`。
  - **preflight 先紅後綠**：版本判斷抽成純函式 `nodeVersionCheck(version)`（行為不變的抽取先做），新增 `tests/preflight.test.ts` 4 項。
    - 舊門檻（major ≥ 18）下 3 項失敗：`20.19.0`、`22.15.1`、`22.5.0` 都判 pass，fix 訊息沒有 22.16。
    - 改成「major > 22，或 22 且 minor ≥ 16」後 4 項全綠：`22.16.0`、`22.20.0`、`23.0.0`、`24.23.0` 判 pass，fix 訊息為 `Install Node.js >= 22.16 …`。
    - 影響分析：`runPreflight` 為 LOW。
  - **install.sh 先紅後綠**：原本只檢查有沒有 `node`，Node 20 也會往下執行。`scripts/test-installer-platform.sh` 新增一段，以排在 PATH 最前面的假 `node`（只在查詢 `process.versions.node` 時回報指定版本，其他呼叫交給真的 node）測三種版本。
    - 紅燈：`Node 20.19.0 should be rejected, installer printed: https://github.com/raybird/Memoria/releases/download/v1.41.2/memoria-linux-x64-v1.41.2.tar.gz`。
    - 綠燈：`install.sh` 新增版本檢查後，20.19.0、22.15.1 失敗並輸出 `Node.js >= 22.16 is required (found <版本>)`，22.16.0 照常印出下載網址。沒有 node 時的訊息也改為 22.16。`bash -n install.sh` 通過。
  - **打包**：`scripts/package-release-artifacts.sh` 把「必須有 `node_modules/better-sqlite3`」改成「不得有」，版面說明拿掉那一行。`pnpm run release:package` 通過（含 `check-delivery-parity.mjs`），`tar -tzf` 的清單中 `better-sqlite3` 出現 0 次，`node_modules` 只剩 `commander`、`zod` 與 pnpm 的中繼檔。
    - stage 目錄的 `pnpm install --prod` 原本是為了帶入原生的 better-sqlite3；commander、zod 早已打包進 `dist/cli.mjs`，這一步現在多餘，但拿掉超出本 Task 範圍，維持不動。
  - **Dockerfile**：基底是 `node:22-slim`（浮動標籤，已是 22.16 之後的版本），本來就沒有安裝編譯工具，原生模組靠預編譯檔；移除依賴後沒有需要刪的步驟，未修改。
  - **CI**：`node18-smoke` 改為 `min-node-smoke`（Node 22.16.0），並在 smoke 前加跑 `pnpm run test:unit`，讓綁定語意、交易與版本門檻的單元測試也在最低版本驗證。`scripts/build.mjs` 的 esbuild `target` 由 `node18` 改為 `node22`。
  - **完成判準**：`pnpm install --frozen-lockfile`、`pnpm run check`、`pnpm run build`（`node dist/cli.mjs --help` 正常）、`pnpm run release:package` 通過；`pnpm run test:unit` 28 項全綠。
  - **最低版本 smoke 本機模擬**：以 Node 22.16.0 執行 `pnpm run test:unit` 28 項全綠、`bash scripts/test-smoke.sh` 通過。22.16 會印 SQLite 警告，smoke 的過濾檢查有實際執行（沒有走跳過分支），輸出中沒有 SQLite 警告。

### Task 3.6 — 全量回歸與既有資料庫相容
- 產出與範圍：用 v1.41.2 的 CLI（better-sqlite3）建立含資料的 `sessions.db`，再用新版讀取、寫入並執行 `verify`；跑 CI 全部測試組。
- 相依：Task 3.2、3.5
- 驗收編號：SCN-002（責任）
- 完成判準：
  - 舊資料庫不需重建即可讀寫，`verify` 通過，記憶筆數與 recall 結果和舊版一致。
  - `pnpm run test:unit`、CI 五組（core、adapters、wiki、http-mcp、repo）、npm-install 組與新的最低版本 smoke 全綠，含 issue-33 跨程序租約與 Daily 併發測試。
  - 推送後 GitHub Actions 全部 job 綠。
- 驗證：全量回歸作外層證據；各 Task 的單元測試已覆蓋底層，這裡不另加重複紅燈。
- 狀態：✅ 已完成
- 證據（2026-12-08，本機 Node 22.20.0）：
  - **舊資料庫相容**：`bash docs/issues/issue-46/probe/compat-old-db.sh <v1.41.2 的 dist/cli.mjs>`，在暫存的 `HOME`／`MEMORIA_HOME` 執行，跑完刪除。
    - 先確認舊 bundle 載入 better-sqlite3、新 bundle 不含它。
    - 舊版（npm 安裝的 1.41.2）寫入：sync 範例 session、三則 remember（一般、`--durable`、`--verify`）、一則 `--supersedes`、repo 註冊與同步、recall 加 explicit feedback、wiki build。
    - 新版不重建直接讀：`verify --json` 全部 pass；stats（遞迴排序後整份比對，排除會被快照本身的 recall 改變的 `recallRouting`）、三個查詢的 recall 命中 id、`brief --global --stdout`（排除時間戳行）與舊版完全相同。
    - 新版寫入：remember 與 repo sync 成功、recall 找得到新寫入的筆記、再次 `verify` 通過。結果：`PASS: old database read with identical results, written by the new build, verify ok`。
    - 反向自檢：在舊版快照之後多寫一筆，比對失敗於 `FAIL: stats differs between old and new on the same database`（events 7→8、sessions 5→6）。
  - **全量回歸（本機）**：`pnpm run test:unit` 28 項全綠；`bash -n install.sh`、`pnpm run release:docs-check` 通過；CI 五組 32 支腳本（含 `test-repo-sync.sh` 的 issue-33 跨程序租約、`test-cli-memory.sh` 的 Daily 併發）、npm-install 組（`test-installer-platform`、`test-service-manager`、`test-npm-install`）、`pnpm run release:package` 與 `test-no-clone-install.sh` 共 37 項全部 exit 0，輸出中沒有任何 `ExperimentalWarning: SQLite`。
  - **最低版本 smoke**：本機以 Node 22.16.0 模擬 `min-node-smoke`，見 Task 3.5 證據。
  - **GitHub Actions**（2026-12-08）：CI 只在推送 main 與 PR 時觸發，使用者選擇推送分支並開草稿 PR #2 只用來跑 CI。run 47985729364（head ee78817）：
    - 第一輪 10 個 job 中 9 個通過，含 `npm install (macos-latest)`、`npm install (ubuntu-latest)`、`Node 22.16 smoke (min supported)`、`Package + no-clone install`、E2E core／adapters／wiki／repo。
    - `E2E (http-mcp)` 失敗於 `✗ 2 of 224 recalls failed during a large ingest`：`test-vector-recall.sh` 已知的偶發失敗（2026-11-26 決定遇到時重跑），測的是向量 helper 在大量 ingest 期間的回應。
    - 依該決定以 `gh run rerun --failed` 重跑，`E2E (http-mcp)` 通過，整個 run 結論 success。
  - **GitHub Actions，完整範圍 HEAD**（2026-12-08，審查 S-3 補記）：run 47986805092（head 17a399f）第 1 輪 `E2E (http-mcp)` 失敗於另一種型態：`test-vector-recall.sh` issue-35 SCN-006 的 `CLI 與 HTTP 的 meta 不同：[1,true,2,true]`，與 Task 3.1 記錄的 SCN-002 `vector_hits` 偶發失敗同源（libSQL 近似索引對同一個庫重複查詢，回傳列數會跳動；審查者不經 core 直接用 helper 重現）。重跑後 10 個 job 全部通過。近 3 次 run 有 2 次在 http-mcp 失敗，測試前提的不穩定另開 issue-48 追蹤（使用者 2026-12-08 決定），本 issue 不修。

## Phase 4 — 無編譯工具鏈安裝驗證與常青文件

### Task 4.1 — 安裝與發行驗證
- 產出與範圍：
  - 執行 `scripts/test-npm-install.sh` 與 `scripts/test-no-clone-install.sh`。
  - 在沒有 python3、make、g++ 的 Node 22 環境（例如 `node:22-slim` 容器）安裝打包出的 tarball，跑 smoke 與兩支技能腳本。
- 相依：Task 3.6
- 驗收編號：SCN-003（責任）
- 完成判準：
  - 兩支安裝腳本 exit 0。
  - 無工具鏈環境裡先確認 `g++`、`make`、`python3` 都不存在，安裝與 smoke 仍通過。
  - 兩支技能腳本產出 payload、推進游標，stderr 不含 SQLite 警告。
  - `dist/cli.mjs` 與獨立發布包 grep 不到 `better-sqlite3`。
- 驗證：安裝層外部行為證據；先確認環境確實沒有工具鏈（反向自檢），避免在有工具鏈的環境誤判通過。
- 狀態：✅ 已完成
- 證據（2026-12-08）：
  - **安裝腳本**：在目前 HEAD 重跑 `scripts/test-npm-install.sh`、`pnpm run release:package` 後的 `scripts/test-no-clone-install.sh`，兩支 exit 0，輸出沒有 SQLite 警告。CI 的 `npm install (ubuntu-latest)`、`npm install (macos-latest)`、`Package + no-clone install` 也通過（Task 3.6）。
  - **無工具鏈環境**：`bash docs/issues/issue-46/probe/no-toolchain-install.sh`（可重跑，需要 docker 與 npm 網路）。
    - 主機端：build 後產出 `npm pack` 套件與 no-clone 發布包；`dist/cli.mjs` 不含 `better-sqlite3`；兩個套件解開後沒有 `node_modules/better-sqlite3`，`*.mjs`、`*.js`、`*.cjs`、`package.json` 也沒有任何一個提到它（README、CHANGELOG 刻意說明這次變更，不列入）。
    - 容器 `node:22-slim`（Node 22.23.5）：先確認 `gcc`、`g++`、`cc`、`make`、`python3`、`python` 都不存在。
    - npm 路線：`npm install -g` 套件後跑 init、sync 範例、remember、recall（有命中）、`brief --global --stdout`、`verify`（ok），再以安裝目錄裡的兩支技能腳本產出 payload（有 entities）、推進游標（`memory_sync_state` 等於 `cursor_after`）；所有命令的 stderr 不含 SQLite 警告，安裝目錄沒有 `better-sqlite3`。
    - no-clone 路線：以發布包自帶的 `install.sh --artifact` 安裝，同一組檢查全部通過。
    - 結果：`PASS`。
  - **反向自檢**：同一段工具鏈偵測在主機上執行，偵測到 `gcc`、`g++`、`cc`、`make`、`python3`、`python`，證明偵測本身有效，容器內「都不存在」不是誤判。

### Task 4.2 — 常青文件與 CHANGELOG
- 產出與範圍：
  - 同步 Node 門檻（22.16）、零編譯安裝與依賴說明：`README.md`、`README.zh-TW.md`、`SPEC.md`、`docs/INSTALL.md`、`docs/OPERATIONS.md`、`docs/MCP_INTEGRATION.md`、`AGENTS.md`（Stack、Environment、node18-smoke 說明）。
  - `skills/memoria-memory-sync/references/REFERENCE.md` 第 9 行的 DB 驅動。issue-47 也會改這個檔的其他段落，合併時注意衝突。
  - `CHANGELOG.md` 的 `[Unreleased]` 記 breaking change（`engines.node`），對應 TBD-1 的 major bump。
- 相依：Task 3.5（可與 Task 4.1 並行）
- 驗收編號：支援 SCN-003
- 完成判準：`pnpm run release:docs-check` 通過；在常青文件中 grep `better-sqlite3`、`>=18`、`Node.js >= 18` 等字樣，只剩歷史紀錄（CHANGELOG 舊版本、issue 文件）。
- 驗證：文件類等價證據。
- 狀態：✅ 已完成
- 證據（2026-12-08）：
  - **修改**：
    - `README.md`、`README.zh-TW.md`：runtime 依賴改為 `commander`、`zod`，SQLite 用內建 `node:sqlite`、安裝不需編譯；門檻 `Node.js ≥ 22.16`。
    - `AGENTS.md`：Project Snapshot 的 SQLite 說明、Environment 的 `>=22.16`、`node --test` 的 glob 說明、CI 清單的 `min-node-smoke`，以及開頭的 Last verified 日期。
    - `docs/INSTALL.md`：Node 門檻、跨平台安裝不需編譯工具、`install.sh` 新的拒絕訊息。
    - `docs/agents/project.md`：現有 runtime 依賴。
    - `docs/agents/architecture.md`：拿掉「better-sqlite3 的預設值」說法，Persistence Layout 新增連線層契約一段（只有 `connection.ts` 命名驅動、三條綁定規則、巢狀交易拋錯、延後載入與警告過濾，以及技能腳本與測試 helper 各自的那一份）。
    - `skills/memoria-memory-sync/SKILL.md`、`deployed/DEPLOYED_SKILL.md` 的 compatibility 改為 `>=22.16`；`references/REFERENCE.md` 第 9 行改為 `node:sqlite`（issue-47 也會改這個檔的其他段落，合併時注意）。
    - `CHANGELOG.md` `[Unreleased]`：breaking change（Node 22.16、改用 `node:sqlite`）、警告過濾，以及 Compatibility and upgrade 四點（先升級 Node、既有資料不需遷移、技能腳本需要同目錄的 `sqlite.mjs`、發行物與 Docker 不再有原生模組）。
  - **未改**：`SPEC.md`、`docs/OPERATIONS.md`、`docs/MCP_INTEGRATION.md` 沒有相關字樣；`docs/_templates/architecture-template.md` 是範本示意值；`skills/memoria-vector/deps.mjs` 的 Node 18.18 是 issue-25 當時的量測紀錄；HANDOVER、RFC、superpowers 計畫與各 issue 文件是歷史紀錄。
  - **完成判準**：`pnpm run release:docs-check` 通過（v1.41.2），`node scripts/check-deployed-skill-sync.mjs` 通過。在 README 兩份、`AGENTS.md`、`CLAUDE.md`、`SPEC.md`、`docs/INSTALL.md`、`OPERATIONS.md`、`MCP_INTEGRATION.md`、`API.md`、`docs/agents/*.md`、技能的 SKILL／references／deployed／resources 文件、`Dockerfile`、`ci.yml` 中 grep `better-sqlite3`、`>= 18`、`≥ 18`、`Node.js 18`、`Node 18`、`node18`：0 筆。CHANGELOG 只有 `[Unreleased]` 說明本次變更的 3 處與舊版本紀錄。
  - **已知限制**：CLI 本身沒有在啟動時檢查 Node 版本。在 22.16 之前的版本直接執行，錯誤會發生在開啟資料庫時，訊息不會指出版本門檻；門檻由 `engines`、`preflight` 與 `install.sh` 把關。（已由 Task 4.3 的 S-2 解決。）

### Task 4.3 — 處理完整範圍審查的發現（review-17a399f.md）
- 產出與範圍：修正 MUST FIX M-1；依使用者 2026-12-08 的決定一併處理 S-1、S-2、S-3、N-1～N-5，N-6、N-7 記入 README 待確認事項不修。
- 相依：Task 4.1、Task 4.2
- 驗收編號：SCN-003（M-1 使它在併發下成立）、SCN-004（N-4 加強斷言）；S-2 補強 SCN-001 的版本門檻
- 完成判準：每項發現有修正與證據（行為變更先紅後綠，並以變異確認測試抓得到）；全量回歸與 Node 22.16.0 的 unit、smoke 通過。
- 驗證：外部行為（技能腳本在別的程序持鎖時仍成功、舊 Node 的錯誤訊息）加單元測試。
- 狀態：✅ 已完成
- 證據（2026-12-08）：
  - **M-1＋S-1＋N-5（busy timeout 與複本）**：
    - `skills/memoria-memory-sync/scripts/sqlite.mjs` 的 `openDatabase` 加 `timeout: BUSY_TIMEOUT_MS`（5000，與 core 的 `SQLITE_BUSY_TIMEOUT_MS` 及 better-sqlite3 的預設值相同）。
    - `scripts/lib/sqlite.cjs` 不再自帶過濾與連線，改以 `require` 包一層技能那份（`require(esm)`，Node 22.16.0 與 22.20.0 都不印額外警告），測試 helper 跟著有 timeout，core 以外只剩一份。
    - `scripts/test-mcp-e2e.sh` 新增「skill scripts wait out another process's lock」：另一個程序以 `BEGIN EXCLUSIVE` 持鎖 1.5 秒時跑 build 腳本、以 `BEGIN IMMEDIATE` 持鎖時跑 update 腳本，兩支都要成功。
    - 紅燈（修正前）：`✗ build-mcp-bridge-payload gave up on the lock: database is locked`；update 腳本另以同樣條件手動重現，23 毫秒 exit 1、`database is locked`。
    - 綠燈：修正後通過。變異：`timeout: 0` → build 那條失敗；`timeout: readonly ? BUSY_TIMEOUT_MS : 0` → update 那條失敗；兩個變異都還原。
  - **S-2（舊 Node 的錯誤訊息）**：
    - `src/core/db/connection.ts` 新增 `MIN_NODE_VERSION`、`isSupportedNodeVersion`、`assertSupportedNodeVersion`，`loadSqlite` 先檢查；`src/cli/preflight.ts` 的 `nodeVersionCheck` 改用同一個判斷（經 `src/core/index.ts` 匯出），門檻只寫在一處。
    - 單元測試 `assertSupportedNodeVersion`：先紅（匯出不存在），後綠；既有 4 項 preflight 測試照常通過。
    - 外部行為：重新 build 後以 Node 20.19.2、20.12.2、18.18.2 執行 `dist/cli.mjs init`，都 exit 1 並印出 `Memoria needs Node.js >= 22.16 for its built-in SQLite (node:sqlite with FTS5); this is Node.js 20.19.2. Upgrade Node.js, for example with nvm or fnm.`（版本號依實際）；22.16.0 正常初始化。修正前分別是 `Cannot read properties of undefined (reading 'DatabaseSync')` 與 `process.getBuiltinModule is not a function`（審查者實測）。
  - **S-3**：Task 3.6 證據補上 run 47986805092 的兩輪結果與 SCN-006 失敗型態；另開 issue-48。
  - **N-1**：拿掉 `WithDbOptions.fileMustExist` 與讀寫模式的檢查（死碼），`verify.ts`、`memory-browser.ts` 的 5 個呼叫點跟著拿掉這個旗標；原測試改為「唯讀開啟不存在的檔會失敗，且不會建立檔案」並多斷言檔案不存在。
  - **N-2**：`runTransaction` 遇到回傳 thenable 的 `fn` 會拋錯並 ROLLBACK；ROLLBACK 本身失敗時改為拋出原本的錯誤。兩項單元測試先紅（`Missing expected exception`；原錯誤被 `database is not open` 蓋掉）後綠。
  - **N-3**：單元測試「SQL 字面字串、引號識別字與註解裡的 `@`／`:`／`$` 不算參數」。這是補上缺漏的特性測試，現行程式本來就通過；變異（拿掉剝除字面值的那行）會讓它失敗，已還原。
  - **N-4**：smoke 的警告段在 `beforeExit` 多發一條訊息不含 SQLite 的 `ExperimentalWarning`，斷言它仍出現在 stderr。變異（過濾器改成吞掉所有 ExperimentalWarning）會讓 `recall --json` 那條失敗，舊斷言抓不到這個變異；已還原並重新 build。
  - **N-5 另一半**：拿掉只轉讀 `db.isOpen` 的 `isDbOpen`，`withDb` 直接讀屬性。
  - **文件**：`docs/agents/architecture.md` 改寫 busy timeout 的說法（core 與技能腳本各自設 5000、要一起改）、交易函式必須同步、載入前的版本檢查、測試 helper 包技能那份；CHANGELOG `[Unreleased]` 的升級說明改為 CLI 會印出寫明 22.16 的錯誤，技能腳本那點補上會等 5 秒的鎖。
  - **回歸**（Node 22.20.0，全部加測試前綴）：`pnpm run check`、`build`、`node dist/cli.mjs --help`、`test:unit`（33 項）、`bash -n install.sh`、`release:docs-check`、`check-deployed-skill-sync`，CI 五組 32 支腳本，`test-installer-platform`、`test-service-manager`、`test-npm-install`，`release:package` 後的 `test-no-clone-install`：44 項全部 exit 0，所有 log 都沒有 `ExperimentalWarning: SQLite`。
  - **Node 22.16.0**：`test:unit` 33 項通過，`test-smoke.sh` 通過且警告段實際執行，`test-mcp-e2e.sh` 通過（含持鎖段）。
  - **影響分析**：`runTransaction`（27 個直接呼叫者）、`openDb`／`loadSqlite`（所有 DB 存取）為 CRITICAL，已告知使用者；在支援的 Node 上不改變它們既有呼叫者的行為，由上列全量回歸確認。

## 使用方式對照

| 情境 | 變更前 | 變更後 |
| --- | --- | --- |
| 全域安裝 | `npm install -g @raybird.chen/memoria`（需下載對應 ABI 之 `better-sqlite3` prebuild 或本機編譯） | `npm install -g @raybird.chen/memoria`（純 JS 零編譯） |
| 獨立安裝包 | 夾帶平台綁定之 `node_modules/better-sqlite3` | 純 `dist/cli.mjs` + 靜態技能檔（不綁平台 ABI） |
| CLI 命令與 DB 路徑 | `memoria <cmd>` 讀寫 `~/.memoria/.memory/sessions.db` | 完全不變 |

## 測試策略

| 驗收編號 | 測試層級與策略 |
| --- | --- |
| SCN-001 | 契約探測 Spike：獨立腳本實測 FTS5 `trigram`、`bm25()`、雙進程 `BEGIN IMMEDIATE`、`null`-prototype row 與 stderr 警告 |
| SCN-002 | 全量回歸測試：舊版 DB 兼容性 + CI 5 大測試組（含 `test-migrations.sh`、`test-repo-edge.sh`、`test-cli-memory.sh`、`test-http-api.sh`、`test-memory-browser.sh`） |
| SCN-003 | 打包與安裝契約：`pnpm run build`、`test-npm-install.sh`、`test-no-clone-install.sh`、無 C++ 工具鏈環境驗證，含兩支技能腳本 |
| SCN-004 | CLI 輸出契約：驗證主要 `--json` 命令 stdout 解析與 stderr 潔淨度 |

## 檢查清單
- [x] Phase 1 探測報告與 Go / Hold 結論已記錄並獲使用者確認（2026-12-04，Go）
- [x] `engines.node` 升級門檻與 semver 策略已拍板（TBD-1：`>=22.16`，major bump）
- [ ] 既有 v1.41.x SQLite 檔案無損相容
- [ ] CI 5 大測試組與安裝測試全綠
- [ ] 常青文件已同步 Node 版本門檻與安裝說明
