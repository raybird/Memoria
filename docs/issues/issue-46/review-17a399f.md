# 審查報告
- 範圍：完整交付範圍
- Reviewed BASE SHA：e242f6fe33001198834c97aa72cb8dbe608c75d4
- Reviewed HEAD SHA：17a399f0f818ecc3e83793b18395c7c644fa57db
- Reviewed patch-id：4e296b7730f27ecfc2491bbf4d2c47da4046d5af（`git diff e242f6f 17a399f | git patch-id --stable`，重算結果相同）
- 獨立 reviewer：Claude Code 隔離 subagent（general-purpose，非原實作者）
- 核准基線：60f7c6b497f99ebc49c436da19424883c8b7569f。推導方式：`git log -1 --format=%H -G '^[[:space:]]*([-*+][[:space:]]+)?\*\*核准來源\*\*[[:space:]]*(:|：)' 17a399f -- docs/issues/issue-46/README.md`。`git diff 60f7c6b 17a399f -- docs/issues/issue-46/README.md` 只動到重構步驟的狀態圖示、Timeline 新增的列與 `**狀態**`；Gherkin 區塊與核准來源都沒有改，原核准仍然有效。

## 問題與風險

### MUST FIX

- **M-1 技能腳本的 SQLite 連線沒有 busy timeout，併發時立刻失敗，舊版會等。** 位置：`skills/memoria-memory-sync/scripts/sqlite.mjs:21`，`new DatabaseSync(dbPath, { readOnly: readonly })` 沒有傳 `timeout`。
  - **原因**：better-sqlite3 的 `timeout` 預設是 5000 毫秒（已安裝的 1.41.2 中 `better-sqlite3/lib/database.js:34`：`'timeout' in options ? options.timeout : 5000`）。`node:sqlite` 的預設是 0。改動前兩支技能腳本用 `new Database(dbPath)`，遇到鎖會等 5 秒；現在一遇到鎖就拋 `database is locked`。
  - **實測**（Node 22.20.0）：另一個程序在 `sessions.db` 上持有鎖 1500 毫秒。
    - `update-mcp-sync-state.mjs`：23 毫秒就以 exit 1 結束，訊息 `database is locked`（鎖是 `BEGIN IMMEDIATE`）。
    - `build-mcp-bridge-payload.mjs`：23 毫秒就以 exit 1 結束，同樣訊息（鎖是 `BEGIN EXCLUSIVE`，對應寫入者 commit 的期間）。
    - 對照：core 的 `memoria remember` 在同樣條件下等了 1231 毫秒後成功。
  - **影響**：
    - 兩支腳本隨套件發布。doctor 的覆蓋率修法、`setup --vector` 的全量 ingest 會跑 build 腳本；多 worktree 同時跑 CLI 是 issue-33 處理的情境。全量讀取期間只要碰到別的程序 commit，就會失敗。這是相對於改動前的行為回歸，SCN-003「照常產出 payload 與推進同步游標」在併發下不成立。
    - 這也是三份複製邏輯分歧造成的行為不一致：core 的 `openDb` 設了 `SQLITE_BUSY_TIMEOUT_MS`，技能腳本那份沒有。`docs/agents/architecture.md` 寫「every connection waits `SQLITE_BUSY_TIMEOUT_MS`」並說技能腳本帶著「the same filter」，對照實作，這句只對 core 成立。
  - **建議**：
    - `openDatabase` 加上 `timeout: 5000`，註明與 core 的 `SQLITE_BUSY_TIMEOUT_MS` 同值。
    - 在 `test-mcp-e2e.sh` 的 issue-46 段落加一個先紅後綠的案例：另一個程序短暫持有鎖時，兩支腳本仍然成功。
    - architecture.md 的說法隨修正一起對齊。

### SHOULD FIX

- **S-1 測試 helper 同樣沒有 busy timeout。** 位置：`scripts/lib/sqlite.cjs:24`。原本 `require('better-sqlite3')` 的測試連線預設等 5 秒，現在是 0。
  - 會被打到的地方：`scripts/test-repo-edge.sh` issue-33 SCN-004 段（約第 239～242 行）。dry-run 程序還在背景輪詢 lease 表時，`db_at`／`db_exec` 就讀寫同一個資料庫；`db_exec` 的 DELETE 在 commit 時要拿 EXCLUSIVE 鎖，剛好碰上輪詢的讀取就會立刻 BUSY，是低機率的偶發失敗來源。
  - 建議與 M-1 一起加 `timeout: 5000`。
- **S-2 CLI 在 22.16 以下執行時，錯誤訊息不會指出版本門檻。** 位置：`src/core/db/connection.ts:36-47`（`loadSqlite`）。實測：
  - Node 20.19.2 執行 `dist/cli.mjs init`：`Cannot read properties of undefined (reading 'DatabaseSync')`。
  - Node 20.12.2：`process.getBuiltinModule is not a function`。
  - 這已在 plan Task 4.2 揭露為已知限制，CHANGELOG 也寫了「the CLI cannot open its database」，揭露本身充分。但 `npm install -g` 碰到 `engines` 只會警告不會擋，最可能踩到的正是這條路徑。建議在 `loadSqlite` 開頭檢查 `process.versions.node`，未達 22.16 就拋出寫明門檻的錯誤；約 3 行，與 preflight 的 `nodeVersionCheck` 共用判斷。不需要使用者決策。
- **S-3 補記 CI 的另一種偶發失敗型態。** PR #2 在 17a399f 的 run 47986805092 第 1 輪，`E2E (http-mcp)` 失敗於 `test-vector-recall.sh` issue-35 SCN-006：`CLI 與 HTTP 的 meta 不同：[1,true,2,true]`。這不是 plan 記的「recalls failed during a large ingest」那種，而是 plan Task 3.1 記的 SCN-002 `vector_hits` 偶發失敗的同類。
  - 我另外驗證與驅動無關：不經過 core，只用 helper 對同一個 4 列向量庫重複查詢。6 次建庫中有 2 次，同一個庫的 15 次查詢回傳列數在 2 和 4 之間跳動（例如 `242424224244244`）。libSQL 近似索引的查詢結果本身不穩定，測試的前提檢查 `build_full_index35` 只驗 helper 的一次呼叫。
  - 該 run 第 2 輪（attempt 2）10 個 job 全部通過，結論 success。
  - 建議：
    - plan 的 Task 3.6 證據補上 17a399f 這次 run 的兩輪結果，以及 SCN-006 這種失敗型態。
    - 測試前提的不穩定另開 issue 追蹤，不在本 issue 修。

### NICE TO HAVE

- **N-1** `src/core/db/connection.ts:141-144`：讀寫模式下 `fileMustExist` 的檢查目前是死碼，所有呼叫端（`verify.ts:49/115`、`memory-browser.ts:31/84/127`）都是 readonly。`tests/connection.test.ts` 的 `refuses to create a missing file` 也只測唯讀，唯讀不存在的檔本來就會失敗，所以這個分支沒有被測到。建議刪掉，或補一個讀寫模式的測試。
- **N-2** `runTransaction`（`connection.ts:172-186`）不擋回傳 Promise 的 `fn`。better-sqlite3 會拋「Transaction function cannot return a promise」；這裡會在非同步工作完成前就 COMMIT。目前 27 個呼叫端的 callback 都是同步的（我用 TypeScript AST 列過），建議加一道防線。另外 ROLLBACK 本身拋錯時會蓋掉原本的錯誤，屬於邊角情況。
- **N-3** 具名參數解析器 `namedParameters` 會先剝掉字串常值與註解，這部分沒有單元測試。目前只有兩個呼叫端傳具名物件（`recall.ts:123`、`memory-attributes.ts:47`），SQL 裡沒有這類字面值，風險低，建議補一項測試。
- **N-4** smoke 的「其他警告照常輸出」用的是自訂型別 `Issue46OtherWarning`。如果過濾器誤吞所有 ExperimentalWarning，這個斷言仍會通過。可以加一條訊息不含 SQLite 的 ExperimentalWarning 斷言。SCN-004 的文字本身已滿足。
- **N-5** 精簡：`isDbOpen(db)` 現在只是 `db.isOpen`，可以拿掉。`scripts/lib/sqlite.cjs` 與技能的 `sqlite.mjs` 過濾邏輯相同；Node 22.12 起可以 `require(esm)`，測試 helper 可以考慮直接重用技能那份，減少一份複本（M-1 正是複本分歧造成的）。
- **N-6** `install.sh:191-197`：`node -p` 回傳非數字時，`[ -lt ]` 的錯誤會讓判斷落入「通過」。實際上不會發生，記錄就好。
- **N-7** Node 24 的 `node:sqlite` 會接受布林綁定（probe 的 features.txt：`bool=1`），better-sqlite3 會拋錯。比原本寬鬆，不構成回歸；bind-hook 記錄到的布林綁定是 0 筆。

## 已查核維度

### 驗收與證據

- **SCN-001**：成立。
  - 證據：`docs/issues/issue-46/probe/results/v22.16.0.tsv` 與 22.20.0、22.23.2、24.23.0 的結果，加上 `features.txt` 與 `technical-analysis.md` 第七節。
  - When 列出的項目在 22.16 以上全部 PASS：FTS5 trigram 與 bm25、WAL（journal_mode 可切換、另一條唯讀連線讀得到資料）、busy_timeout 加 BEGIN IMMEDIATE 雙程序（5000 時等約 1502 毫秒；反向自檢 0 與 300 都會失敗）、null-prototype row。
  - ExperimentalWarning 的狀態與對 stderr 的影響已記錄（22.x 會印，24 不印；靜態 import 擋不住是反向自檢）。
  - `named_params`／`bind_values` 標 FAIL 是驅動之間的差異紀錄，不在 SCN-001 的探測清單內，已由薄層處理並以單元測試鎖住。
  - 我沒有重跑 probe：它需要能載入 better-sqlite3 的舊 CLI。改以 22.16.0 的 unit 與 smoke 間接確認 FTS5 與 busy timeout 可用。
- **SCN-002**：成立，CI 有附註。
  - 舊資料庫：`probe/compat-old-db.sh` 以 npm 安裝的 1.41.2 寫入，新版不重建直接讀寫，verify 通過，stats、recall、brief 與舊版一致，並有反向自檢（多寫一筆就比對失敗）。
  - CI：ee78817 的 run 47985729364 全綠（http-mcp 已知偶發失敗，重跑後通過）。ee78817..17a399f 只改文件與 probe 腳本，程式內容相同。17a399f 的 run 47986805092 第 1 輪 http-mcp 失敗於 S-3 的 libSQL 偶發，第 2 輪 10 個 job 全綠。
  - issue-33 跨程序租約（`test-repo-sync`、`test-repo-edge`）與 Daily 併發（`test-cli-memory`）都在 CI 的 core／repo 組通過，我本機重跑 `test-repo-sync`、`test-cli-memory` 也通過。
- **SCN-003**：部分成立，被 M-1 擋住。
  - 已成立：
    - `dist/cli.mjs` 不含 better-sqlite3，`node:sqlite` 只透過 `process.getBuiltinModule` 載入（bundle 第 18049 行）。
    - 打包腳本改為禁止帶 `node_modules/better-sqlite3`。
    - `probe/no-toolchain-install.sh` 在 `node:22-slim` 容器（Node 22.23.5）內先確認沒有工具鏈並有反向自檢，npm 與 no-clone 兩條路線都能安裝、smoke 通過、技能腳本產出 payload 並推進游標。
    - `test-mcp-e2e.sh` 的隔離段先確認 better-sqlite3 解析不到，我本機重跑通過。
    - `package.json` 的 `files` 含 `skills/memoria-memory-sync/`，release 打包是 `cp -R` 整個目錄，`setup` 從 runtimeRoot 執行腳本；三條路徑都會帶上 `sqlite.mjs`。
  - 未成立：技能腳本在併發下的行為相對改動前退化，見 M-1。
- **SCN-004**：成立。
  - `test-smoke.sh` 的新段落在會印警告的 Node 上，對 `recall --json`、`brief --global --stdout`、`repo status --json` 檢查三件事：stdout 可解析、stderr 沒有 SQLite 警告、DB 開啟後才發出的另一個警告仍出現在 stderr。
  - 我在 Node 22.20.0 與 22.16.0 都跑過，兩次都實際走到檢查分支，沒有走跳過分支。
  - 斷言強度的建議見 N-4。

### 相關失敗面

| 輸入／狀態 | 預期 | 現有覆蓋 | 判定 |
| --- | --- | --- | --- |
| 綁定 `undefined`（位置與具名） | 綁成 NULL | 單元測試先紅後綠 | 通過 |
| 具名物件多給鍵 | 忽略 | 同上 | 通過 |
| 具名物件缺鍵 | 拋錯 | 同上 | 通過 |
| 綁定陣列 | 不該出現 | 以 TypeScript AST 列出 254 個 statement 呼叫：陣列全部以 `...` 展開，具名物件只出現在第一個參數，沒有 Date、布林、Buffer 綁定 | 無風險 |
| 讀取 BLOB 或超過 2^53 的整數 | 不該出現 | 沒有 BLOB 欄、沒有 `lastInsertRowid` 使用者 | 無風險 |
| null-prototype row 呼叫原型方法 | 不該出現 | grep `hasOwnProperty`、`instanceof Object`、`getPrototypeOf` 無結果；probe 確認 JSON、zod、展開正常 | 通過 |
| better-sqlite3 舊 API 殘留 | 無殘留 | `.transaction(`、`.immediate(`、`.raw(`、`.pluck(`、`.iterate(`、`.columns(`、`.pragma(`、`inTransaction`、`db.open` 在 src、scripts、skills 都是 0 筆；`.raw().get()` 改為 `Object.values(row)[0]`，driver 裡的 `.transaction()` 改為 `BEGIN`／`COMMIT` | 通過 |
| 巢狀交易 | 拋錯；core 沒有巢狀 | 執行期 nest-hook 3588 次呼叫、0 次巢狀；我另以 AST 確認 27 個交易 callback 都沒有呼叫接收 `dbPath` 的函式，不會經連線池拿到同一條連線再開交易 | 通過 |
| 回傳 Promise 的交易函式 | 拋錯 | 目前沒有，但沒有防線 | N-2 |
| 已關閉的池中連線 | 重開 | `isOpen` 測試先紅後綠 | 通過 |
| busy timeout：core | 等 5000 毫秒 | probe 與我的實測都有等 | 通過 |
| busy timeout：技能腳本 | 等（舊行為） | 立即失敗 | M-1 |
| busy timeout：測試 helper | 等 | 立即失敗 | S-1 |
| 依賴的 compile option | 兩個驅動相同 | `foreign_keys`、DQS、`recursive_triggers`、LIKE 兩邊相同；SQL 沒有 `DELETE`／`UPDATE ... LIMIT`，沒有用 SQL 的數學函式 | 通過 |
| 22.16 以下的 Node | 被擋下 | `engines`、preflight（單元測試）、`install.sh`（假 node 測試先紅後綠）會擋；CLI 本身只給難懂的錯誤 | S-2 |
| lockfile | 只刪 better-sqlite3 相關 | 281 行全是刪除、沒有新增行；刪掉的都是 better-sqlite3 加 prebuild-install 的依賴鏈；commander、zod、esbuild、tsx、typescript、@types/node 版本不變 | 通過 |

### 需求、架構、安全、品質

- **架構**：在 `src/` 中只有 `connection.ts` 提到驅動，其他 DB 模組只用 `DbConnection`／`DbStatement`。技能腳本與測試 helper 各有一份，理由已寫明：技能腳本在 bundle 之外單獨執行，scripts/ 不隨套件發布。
- **警告過濾**：三份過濾邏輯相同，只吞「類型是 ExperimentalWarning 且訊息含 SQLite」那一條；都裝在載入 `node:sqlite` 之前。core 那份在第一次開連線時才載入，涵蓋 CLI、`serve` 與直接引用 core 的程式。esbuild 的 `target` 改為 node22，沒有 external。
- **跨 Task 重複**：分歧只有 busy timeout 一處，已列為 M-1／S-1；其餘精簡建議見 N-1、N-5。
- **安全**：沒有新增攻擊面；具名參數仍走 prepared statement。
- **常青文件**：README 兩份、AGENTS.md、docs/INSTALL.md、docs/agents/project.md、技能的三份文件、CHANGELOG `[Unreleased]` 都與實作一致。唯一不一致是 architecture.md 的「every connection waits」與「same filter」，隨 M-1 一起修。

### 豁免、待確認與限制

- **豁免**：沒有。
- **待確認**：TBD-1～4 都已解決；本報告沒有需要使用者決策的項目。
- **已揭露的限制**：CLI 啟動時不檢查 Node 版本（S-2）、test-vector-recall 的偶發失敗（S-3 補充）。兩者揭露都充分，對交付的影響可以接受。
- **我實際跑的命令**：全部加 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u NODE_OPTIONS`。
  - Node 22.20.0：
    - `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run test:unit`（28 項全過）、`bash scripts/test-smoke.sh`：全部 exit 0。
    - `test-mcp-e2e`、`test-installer-platform`、`test-migrations`、`test-repo-sync`、`test-cli-memory`、`test-http-api`、`test-memory-browser`、`test-repo-promotion`、`bash -n install.sh`、`pnpm run release:docs-check`：全部 exit 0，各 log 都沒有 `ExperimentalWarning: SQLite`。
  - Node 22.16.0：`pnpm run test:unit` 28 項全過，`bash scripts/test-smoke.sh` 通過，警告檢查分支有實際執行。
  - 其他實驗：
    - Node 20.19.2／20.12.2 執行 `dist/cli.mjs init`，錯誤訊息見 S-2。
    - 鎖競爭實測見 M-1。
    - libSQL helper 查詢穩定度實驗見 S-3。
- **CI 狀態**：run 47986805092（head 17a399f）第 1 輪 http-mcp 失敗（S-3 的 libSQL 偶發），第 2 輪 10 個 job 全部成功，結論 success。

## 流程判定
RETURN TO execute-task（有 1 項 MUST FIX：M-1 技能腳本的 SQLite 連線沒有設 busy timeout，併發時相對舊版退化）
