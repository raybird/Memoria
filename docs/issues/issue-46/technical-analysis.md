# Issue 46 技術分析：`node:sqlite` (`DatabaseSync`) 取代 `better-sqlite3`

- **分析日期**：2026-12-04

## 一、本機初步探測事實（2026-12-04 實測）

於本機 Node `v22.20.0` 執行獨立探測（不觸及任何專案資料）取得以下實證：
- **模組匯出**：`node:sqlite` 提供 `DatabaseSync`、`StatementSync`、`backup`、`constants`。
- **內建 SQLite 版本**：`3.50.4`。
- **FTS5 + `trigram` + `bm25()`**：實測建立 `CREATE VIRTUAL TABLE t USING fts5(body, tokenize="trigram")` 並查詢中文片語 `"測試記"` 成功命中並回傳 `bm25()` 分數。
- **關鍵差異 1（Null-Prototype Row）**：`StatementSync.get()` / `.all()` 回傳 `[Object: null prototype]`（`Object.create(null)`），而非一般 JS `Object`。若現有程式或測試呼叫 `row.hasOwnProperty(...)`、`Object.getPrototypeOf(row)` 或嚴格深比對（`assert.deepStrictEqual` 與普通字面值物件比對），會產生行為差異！
- **關鍵差異 2（ExperimentalWarning）**：在 Node `v22.20.0` 載入 `node:sqlite` 會於 stderr 輸出：
  `(node:<pid>) ExperimentalWarning: SQLite is an experimental feature and might change at any time`
  這對主張 `--json` 與乾淨 stderr 的 CLI 工具及依賴 stderr 檢查的測試腳本是實質風險。
- **關鍵差異 3（無內建 `.transaction()`）**：`DatabaseSync` 沒有 `better-sqlite3` 的 `db.transaction(fn)` / `.immediate()` 高階封裝；專案內 27 處呼叫必須改由統一薄封裝提供（需處理巢狀交易 SAVEPOINT 若存在、以及例外時強制 `ROLLBACK`）。
- **關鍵差異 4（連線選項對應）**：
  - `better-sqlite3` 的 `{ readonly, fileMustExist, timeout: 5000 }` 對應 `node:sqlite` 的 `{ readOnly, timeout }`（注意大小寫 `readOnly` 與確認 `fileMustExist` 是否需於開啟前檢查或改以 SQLite flag / `fs.existsSync` 實作，避免唯讀/存在性語意改變）。
  - `DatabaseSync` 是否有 `db.open` 屬性（`connection.ts:36` 使用 `!db.open`）與 `db.pragma(...)` 語法（`better-sqlite3` 專屬 helper，`node:sqlite` 需改用 `db.exec('PRAGMA ...')` / `db.prepare('PRAGMA ...').get()`）皆須在 Phase 1 逐一盤點驗證。

## 二、方案選型與取捨

### 方案比較

| 方案 | 做法摘要 | 優點 | 缺點與代價 |
| --- | --- | --- | --- |
| **方案 A（採用，TBD-2）：Phase 1 探測過關後直接單一遷移至 `node:sqlite`** | 先完成相容性探測與 `engines.node` 決策；通過後將 `src/core/db/` 集中改用薄型 `DbHandle` 封裝 `node:sqlite`，移除 `better-sqlite3` | 最終只維護單一 SQLite 實作；達成真正的零 C++ 依賴單檔交付；測試矩陣不翻倍 | 需要明確調升 `engines.node`（breaking change，對應 major/minor 公告）；若 Node 22 的 `ExperimentalWarning` 不可接受，須等到最低支援升至 Node 24 |
| **方案 B：抽象 `DbAdapter` 雙後端共存（過渡期）** | 保留 `better-sqlite3` 作為 Node 18/20 fallback，Node 22+ 走 `node:sqlite` | 暫時不破壞 Node 18/20 相容性 | 仍需在 `package.json` 保留 `better-sqlite3`（optionalDependencies 仍觸發編譯警告與打包複雜度），且 CI 必須雙倍跑完兩套後端，增加長期維護負擔 |
| **方案 C：Phase 1 探測後暫緩遷移（Hold）** | 只收斂 `src/core/db/` 連線與交易薄層，暫時維持 `better-sqlite3`，待 Node 24 LTS 成為預設基準後再切換 | 當下零 breaking change，同時把未來切換成本降到最低 | 短期內 `better-sqlite3` 的 native addon 安裝摩擦仍存在 |

### 關鍵差異（`connection.ts` 呼叫形狀示意）

```diff
- import Database from 'better-sqlite3'
- db = new Database(dbPath, { readonly, fileMustExist: Boolean(opts.fileMustExist), timeout: SQLITE_BUSY_TIMEOUT_MS })
- db.transaction(() => { ... }).immediate()
+ import { openDb, runTransaction } from './connection.js' // 內部封裝 node:sqlite DatabaseSync
+ db = openDb(dbPath, { readonly, fileMustExist: Boolean(opts.fileMustExist), timeoutMs: SQLITE_BUSY_TIMEOUT_MS })
+ runTransaction(db, 'immediate', () => { ... })
```

## 三、架構影響評估

1. **核心資料庫層（`src/core/db/`）**：
   - 只有 3 個檔案實際建構連線，其餘 9 個檔案僅吃型別；一旦引入統一薄封裝與 `runTransaction(db, mode, fn)`，實作變動高度收斂在 `src/core/db/`。
   - `pragma()` 呼叫點需全 repo grep 盤點並替換為標準 SQL `PRAGMA` 語句。
2. **建置與發行鏈（`scripts/build.mjs`、`scripts/package-release-artifacts.sh`、`install.sh`）**：
   - 移除 `external: ['better-sqlite3']` 後，`dist/cli.mjs` 成為完全自足的單一檔案，大幅簡化獨立安裝包與 `test-no-clone-install.sh` / `test-npm-install.sh`。
3. **測試腳本（15+ 支 `scripts/test-*.sh` 與 `*-driver.mts`）**：
   - 目前 23 支腳本提到 `better-sqlite3`，其中 15 處以 `require('better-sqlite3')` 或 `import` 載入 用於直接讀寫 DB 做斷言；遷移時需統一改用 `node:sqlite`（或共用的小型查詢 helper），這也是建議先推進 `issue-45` 的原因之一。
4. **語意向量外掛（`skills/memoria-vector/`）**：
   - 使用獨立的 `@libsql/client`，與核心 `better-sqlite3` 解耦，本 issue 不觸及。

## 四、待釐清項目（排入 Phase 1 探測）

1. 全 repo 盤點 `db.pragma(...)`、`db.open`、`db.inTransaction`、巢狀 `db.transaction()` 與 `better-sqlite3` 專屬錯誤碼（`err.code === 'SQLITE_BUSY'` 等）的實際用法清單。
2. 確認 `node:sqlite` 在 Node 22 與 Node 24（如可用）下的 `ExperimentalWarning` 行為，以及是否能／該不該在 CLI 層處理，或直接以 Node 24 作為目標版本。
3. 確認 `Object.create(null)` row 是否對現有 `zod` schema、`JSON.stringify`、`assert.deepStrictEqual` 或前端序列造成破壞，決定是否在薄層統一 `{ ...row }` 或調整比對方式。
4. 確認 `verify.ts`（跨進程讀取不吃舊連線快取）與 `issue-33` 跨進程 `BEGIN IMMEDIATE` 租約在 `node:sqlite` 下的實測結果。

## 五、盤點核對（2026-12-04）

逐項對照程式碼與本機實測，確認或更正前四節的內容：

| 項目 | 文件原述 | 核對結果 |
| --- | --- | --- |
| 交易呼叫 | 27 處 | 正確：`src/` 有 27 處 `.transaction(`，其中 2 處接 `.immediate()` |
| 建構連線的檔案 | 3 處 | 正確：`connection.ts:38`、`schema.ts:574`、`verify.ts:49` |
| 只引用型別的檔案 | 9 處 | 正確：`src/` 共 12 個檔案從 `better-sqlite3` 匯入，扣掉上面 3 個 |
| 表數 | 27 張 | 更正為 30 張：新 `init` 的 DB 有 29 張一般表與 1 張 FTS5 虛擬表（不含 FTS5 影子表） |
| `db.pragma(...)` | 需盤點替換 | `src/` 沒有任何 `db.pragma(` 呼叫，這項不用改 |
| `db.open` | 需確認 | **新發現的風險**：`node:sqlite` 的 `DatabaseSync` 也有 `open`，但它是開啟連線的方法，一律為真；連線狀態要看 `isOpen`。`connection.ts:36` 的 `!db.open` 照搬過去不會報錯，只會讓連線池永遠不重開已關閉的連線，Phase 2 的薄層要改用 `isOpen` 並補測試 |
| null-prototype row | 需確認 | 確認：`node:sqlite` 22.20.0 的 `get()` 回傳原型為 `null` 的物件 |
| FTS5 `trigram` 與 `bm25()` | 已實測 | 重測確認：SQLite 3.50.4，中文三字查詢命中 |
| `ExperimentalWarning` | 22.20.0 會印 | Node 22.23.2 也會印；Node 20.19.2 沒有 `node:sqlite`（`ERR_UNKNOWN_BUILTIN_MODULE`） |
| Node 24 的穩定度 | 已升為 Active Development | 本機沒有 Node 24，未實查，排入 Phase 1 |
| Node 18／20 使用者 | 調升門檻會影響他們 | 兩者都已過官方維護期，Node 22 也只維護到 2027-04。調升門檻仍是 major bump，但影響面比文件描述的小，可作為 TBD-1 的參考 |
| 測試腳本引用 | 20+ 處 `require` | 更正為 15 處載入（23 支腳本提到 `better-sqlite3`），已改第三節 |
| Docker 映像 | 需搬運 native module | repo 根目錄的 `Dockerfile` 以 `node:22-slim` 為基底、`pnpm install` 時編譯 `better-sqlite3`；已列入 README 涉及檔案 |
| `SPEC.md` 跨進程陳述 | §119 過時 | 正確：`SPEC.md:119` 原寫 cross-process concurrency is a documented v1 limitation，已依 TBD-3 另行修正 |

## 六、`better-sqlite3` API 用法清冊（Task 1.1，2026-12-04）

盤點範圍為 `src/`、`scripts/`、`skills/memoria-memory-sync/scripts/`，命令在 repo 根目錄執行，結果以 `76cf7e0` 為準。「對應」一欄是 `node:sqlite`（`DatabaseSync`）的寫法；標「探測」的由 Task 1.2 實測。

### 產品程式（`src/`）

| 用法 | 處數與位置 | 對應 | 盤點命令 |
| --- | --- | --- | --- |
| 建構連線 | 3 處：`connection.ts:38`（連線池）、`schema.ts:574`（`initDatabase`，用完即關）、`verify.ts:49`（完整性檢查，刻意不進連線池） | `new DatabaseSync(path, { readOnly, timeout })`；`timeout` 就是 busy_timeout（探測） | `grep -rnF "new Database(" src` |
| `readonly` 選項 | 30 處 `withDb(..., { readonly: true })`，另有 `verify.ts:49` 直接建構 | 選項名改為 `readOnly` | `grep -rn "readonly: true" src` |
| `fileMustExist` | 5 處：`memory-browser.ts:31/84/127`、`verify.ts:49/115`，經 `connection.ts:38` 傳給驅動 | 沒有對應選項；唯讀開啟不存在的檔會失敗，但錯誤訊息不同。開啟前先檢查檔案存在（探測） | `grep -rnF fileMustExist src` |
| `db.open`（連線是否開著） | 1 處：`connection.ts:36` 的 `!db.open` | `node:sqlite` 的 `open` 是方法、恆為真，照搬會讓連線池永遠不重開已關閉的連線；改看 `isOpen` | `grep -rnF "db.open" src` |
| `db.close()` | `schema.ts:1014`、`verify.ts`，以及 `closeAllConnections()`（`serve`、`setup --serve` 關機時呼叫） | 相同 | `grep -rnF ".close()" src/core` |
| `.transaction(fn)()` | 27 處，分布在 10 個檔：`git-summary` 7、`prune-export` 4、`git-repo` 3、`git-scan` 3、`recall` 3、`git-promote` 2、`memory-note` 2、`git-sync-lease` 1、`telemetry` 1、`schema` 1 | 沒有交易包裝；以 `BEGIN`／`COMMIT`／`ROLLBACK` 自行實作（Task 2.2 的 `runTransaction`） | `grep -rcF ".transaction(" src` |
| `.immediate()` | 2 處：`git-sync-lease.ts:57`（取租約）、`git-promote.ts:229`（`updatePromotedSummary`，先讀後寫） | `BEGIN IMMEDIATE`；雙程序競爭行為要探測 | `grep -rnF ".immediate(" src` |
| 巢狀交易（交易裡再呼叫交易函式） | 0 次，見下方「巢狀交易的執行期偵測」 | better-sqlite3 會改用 savepoint；`node:sqlite` 在交易中再 `BEGIN` 會直接報錯，不會靜默出錯 | 執行期偵測 |
| `SQLITE_BUSY` 判斷 | 0 處。原盤點的 8 處都是註解與常數 `SQLITE_BUSY_TIMEOUT_MS`，沒有程式依錯誤碼分支；租約忙碌（`repository_sync_busy`）靠 `git_sync_leases` 表輪詢，不靠驅動錯誤 | 不需要對應；Task 2.2 的 `isBusyError` 取消 | `grep -rnF SQLITE_BUSY src`；`grep -rnE "\.code ?===" src` |
| `run().changes` | 12 處，分布在 `git-promote`、`git-scan`、`git-sync-lease`、`git-repo`、`memory-attributes`、`telemetry`、`prune-export`；用 `=== 0`、`=== 1`、`> 0` 與 `+=` | `run()` 同樣回傳 `{ changes, lastInsertRowid }`；預設是 number 還是 bigint 要探測，bigint 會讓 `=== 1` 恆為假 | `grep -rnF ".changes" src` |
| `@name` 具名參數 | 3 個檔：`memory-attributes.ts`（9 處）、`recall.ts`（2 處）、`brief.ts`（1 處），以不帶前綴的物件鍵綁定 | 預設允許不帶前綴的鍵（`allowBareNamedParameters`），要探測 | `grep -rnoE "@[a-z_]+" src/core/db` |
| `PRAGMA` | 全部經 `prepare(...).all()`：`table_info`（schema 遷移、verify）、`quick_check`（verify）；沒有 `db.pragma()`，沒有設定 `journal_mode` | 相同 | `grep -rn PRAGMA src` |
| journal 模式 | 沒有設定，沿用 SQLite 預設（rollback journal）；Memoria 不使用 WAL | 預設相同，要探測；WAL 依 SCN-001 另行確認可用 | `grep -rn journal_mode src` |
| 型別引用 | 12 個檔 import `better-sqlite3`：3 個建構連線（`connection`、`schema`、`verify`）、9 個只用 `Database.Database` 型別 | 改指內部 `DbConnection` 型別（Task 2.1） | `grep -rlF "from 'better-sqlite3'" src` |
| `pluck`、`raw`、`iterate`、`expand`、`safeIntegers`、`function`、`aggregate`、`backup`、`serialize`、`loadExtension`、`inTransaction` | 0 處 | 不需要對應 | `grep -rnF -e ".pluck(" -e ".raw(" -e ".iterate(" src` 等 |
| 讀 libSQL 向量庫 | `recall-vector.ts:141`：以 `withDb(filePath, { readonly: true })` 開啟 `LIBSQL_URL` 指向的 libSQL 檔，`COUNT(*) ... NOT INDEXED`（doctor 的向量覆蓋率） | 用 `node:sqlite` 唯讀開啟 libSQL 建立的檔並計數，要探測 | `grep -rn "withDb(filePath" src` |
| 查詢結果的列 | 全部 `get()`／`all()` | `node:sqlite` 回傳原型為 `null` 的物件；經 `zod`、`JSON.stringify`、`stableStringify` 的行為要探測 | — |

`verify.ts:28` 的註解記載 better-sqlite3 長壽連線在別的程序寫入後誤報 FTS5 索引損毀（issue-14），所以完整性檢查每次都開新連線。換驅動後仍維持開用即關，不因可能不再發生就改回連線池。

### 巢狀交易的執行期偵測

靜態看不準：同一路徑的連線會共用（`withDb` 連線池），交易裡呼叫的函式可能拿到同一條連線再開交易。改在執行期偵測：[`probe/nest-hook.mjs`](probe/nest-hook.mjs) 以 `--import` 預載，包住 better-sqlite3 的 `Database.prototype.transaction`，每次呼叫時記下 `db.inTransaction` 與呼叫堆疊。

- 執行：Node 22.20.0、`76cf7e0`，`pnpm run build` 後設 `I46_REPO`、`I46_NEST_LOG` 與 `NODE_OPTIONS="--import <probe/nest-hook.mjs 絕對路徑>"`，依序跑 CI 五組共 32 支腳本，命令前加 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME`。32 支都 exit 0。
- 結果：記錄 3588 次交易呼叫，`NESTED` 0 次。
- 覆蓋：把堆疊位置對回函式，27 處 `.transaction(` 所在的 27 個函式全部至少被走到一次（呼叫最多的是 `runMigrations`、`buildMemoryIndex`、`recordNoteProvenance`、`tryAcquireSyncLease`）。技能腳本 `update-mcp-sync-state.mjs:77` 也有 1 處交易，同樣不是巢狀。
- 反向自檢：同一個鉤子下用 `:memory:` 資料庫在交易裡呼叫另一個交易函式，記錄為 `NESTED`；證明鉤子抓得到巢狀交易。
- 結論與限制：測試走到的路徑都沒有巢狀交易，Task 2.2 的 `runTransaction` 不需要 savepoint。測試沒走到的路徑仍可能巢狀；換驅動後那種情況會在 `BEGIN` 直接報錯，不會靜默出錯。Task 2.2 讓 `runTransaction` 在連線已在交易中時拋出明確錯誤，Phase 2 仍用 better-sqlite3 時就能抓到。

### 測試腳本與技能腳本

- 測試腳本：21 支載入 `better-sqlite3`，含 `$BSQ` 路徑變數定義共 64 行（`node -e` 內的 `require('better-sqlite3')`、`require('$ROOT_DIR/node_modules/better-sqlite3')`、`require('$BSQ')`，以及 4 支 `.mts` 的 `import`）。最多的是 `test-prune.sh`（15）、`test-migrations.sh`（10）、`test-cli-memory.sh`（9）。原盤點的「15 處」只數到以套件名載入的寫法。命令：`grep -rlF better-sqlite3 scripts`，逐檔 `grep -cE "require\(['\"]better-sqlite3|from ['\"]better-sqlite3|node_modules/better-sqlite3'\)|\\$BSQ"`。
- 建置與打包：`scripts/build.mjs`（`external`）、`scripts/package-release-artifacts.sh`（搬運與檢查 `node_modules/better-sqlite3`）。
- 技能腳本（TBD-4）：`build-mcp-bridge-payload.mjs:164` 以 `{ readonly: true }` 開啟，`update-mcp-sync-state.mjs:60` 以讀寫開啟、`:77` 有一處 `.transaction(`。

### 對 Task 1.2 探測項目的影響

- 加測：`run().changes` 的型別（number 或 bigint）、以 `node:sqlite` 唯讀開啟 libSQL 建立的向量庫並 `COUNT(*) ... NOT INDEXED`、預設 journal 模式與現行相同。
- busy 錯誤：產品程式沒有依錯誤碼分支，探測只需確認等待行為與逾時後會報錯，不需要決定辨識欄位。
- savepoint：不需要探測（見上方巢狀交易結論）。

## 七、`node:sqlite` 相容性探測（Task 1.2，2026-12-04）

### 怎麼跑

[`probe/run-probe.sh`](probe/run-probe.sh) `<輸出目錄> <node 執行檔>...`，可選 `PROBE_VECTORS_DB` 指向 libSQL 向量庫（只讀副本）。

- 腳本先用目前的 CLI（v1.41.2，better-sqlite3）建立舊版 `sessions.db`：`init`、`sync` 範例 session、`remember` 一則筆記、`index build`。
- 接著在每個指定的 Node 上執行 [`probe/probe.mjs`](probe/probe.mjs)。
  - 跨程序鎖的另一個程序是 [`probe/lock-holder.mjs`](probe/lock-holder.mjs)。
  - better-sqlite3 載入得到時當對照組，同一組操作在兩個驅動上並排比對；Node 24 的 ABI 不同、載入不到，那一欄只有 `node:sqlite` 的結果。
- 每個版本的完整輸出在 [`probe/results/`](probe/results/)，個人路徑與 pid 已遮蔽。
- Node 22.13.0～22.19.0 與 24.23.0 是從 nodejs.org 下載的官方 tarball，以 SHASUMS256 核對；22.20.0 與 22.23.2 是本機 nvm 的版本。

### 結果

| 項目 | 22.13.0 | 22.15.0 | 22.16.0 | 22.20.0 | 22.23.2 | 24.23.0 |
| --- | --- | --- | --- | --- | --- | --- |
| api（`isOpen`、`timeout`、`readOnly`、`setAllowUnknownNamedParameters`、`getBuiltinModule`） | FAIL | FAIL | PASS | PASS | PASS | PASS |
| FTS5 `trigram` 與 `bm25()` | FAIL | FAIL | PASS | PASS | PASS | PASS |
| journal 模式 | PASS | PASS | PASS | PASS | PASS | PASS |
| `busy_timeout` 加 `BEGIN IMMEDIATE` 雙程序 | PASS | PASS | PASS | PASS | PASS | PASS |
| null-prototype row | PASS | PASS | PASS | PASS | PASS | PASS |
| 舊版 `sessions.db` 讀寫 | FAIL | FAIL | PASS | PASS | PASS | PASS |
| `run().changes` 型別 | PASS | PASS | PASS | PASS | PASS | PASS |
| 具名參數 | 差異 | 差異 | 差異 | 差異 | 差異 | 無對照 |
| 綁定值 | 差異 | 差異 | 差異 | 差異 | 差異 | 無對照 |
| 連線預設值 | PASS | PASS | PASS | PASS | PASS | PASS |
| 唯讀開啟不存在的檔 | PASS | PASS | PASS | PASS | PASS | PASS |
| libSQL 向量庫唯讀計數 | PASS | PASS | PASS | PASS | PASS | PASS |
| 只抑制 SQLite 警告 | PASS | PASS | PASS | PASS | PASS | PASS |

逐項說明：

- **FTS5（決定下限）**：22.13～22.15 的 `node:sqlite` 沒有編入 FTS5，建立 `recall_fts` 回 `no such module: fts5`。舊資料庫的 session 寫入會觸發 `recall_fts` 的 trigger，所以連寫入都失敗。另以 [`probe/feat.mjs`](probe/feat.mjs) 逐一測 22.13～22.19：FTS5 與 `timeout` 選項從 22.16.0 起才有，`isOpen` 與 `setAllowUnknownNamedParameters` 從 22.15.0 起才有。22.16.0 的 SQLite 是 3.49.1。TBD-1 的下限因此修訂為 `>=22.16`。
- **api**：`timeout` 選項等同 `PRAGMA busy_timeout`。不支援的版本會靜默忽略這個選項（busy_timeout 仍是 0），所以 22.16 以下不能只靠選項。`readOnly` 在 22.13 已生效，`process.getBuiltinModule` 全部版本都有。
- **journal 模式**：新檔預設 `delete`，和 better-sqlite3 相同；Memoria 不設 `journal_mode`，換驅動不改變磁碟格式。`PRAGMA journal_mode = WAL` 可切換，另一條唯讀連線讀得到資料。
- **雙程序鎖**：另一個程序以 `BEGIN IMMEDIATE` 持有寫鎖 1500 毫秒。
  - `busy_timeout = 5000`：等了約 1502 毫秒後成功寫入，最後兩邊的列都在。
  - 反向自檢：`busy_timeout = 0` 時 0～1 毫秒就失敗；`300` 時約 301 毫秒失敗。
  - 錯誤形狀為 `code: ERR_SQLITE_ERROR`、`errcode: 5`、`errstr: database is locked`。產品程式不依錯誤碼分支（第六節），只需要等待行為一致。
- **null-prototype row**：`get()` 回傳原型為 `null` 的物件。`JSON.stringify`、`stableStringify`、`zod` 解析（輸出為一般物件）、展開與 `structuredClone` 的結果都和一般物件相同。唯一不同是直接放進樣板字串會拋錯（沒有 `toString`）；產品程式沒有對 row 呼叫原型方法（`grep -rnE "\.hasOwnProperty\(|instanceof Object|Object\.getPrototypeOf" src/core src/server.ts` 無結果）。
- **舊版資料庫**：v1.41.2 建立的 30 張表，`node:sqlite` 可直接計數、FTS 查詢、在交易中寫入 session（trigger 同步寫進 `recall_fts`），`PRAGMA quick_check` 為 `ok`；寫完再用 better-sqlite3 讀回同一列，內容一致。
- **連線預設值**：`foreign_keys = 1`、雙引號字串常值被拒、`recursive_triggers = 0`、`LIKE` 不分大小寫，兩個驅動完全相同。
- **libSQL 向量庫**：以 `readOnly` 開啟本機向量庫副本，`COUNT(*) ... NOT INDEXED` 兩個驅動都是 4694。
- **具名參數（差異）**：多給的鍵 better-sqlite3 忽略，`node:sqlite` 拋錯，可用 `setAllowUnknownNamedParameters(true)` 恢復。缺少的鍵 better-sqlite3 拋錯，`node:sqlite` 則靜默綁成 NULL。
- **綁定值（差異）**：`undefined` 在 better-sqlite3 綁成 NULL，在 `node:sqlite` 拋 `ERR_INVALID_ARG_TYPE`；布林兩者在 Node 22 都拋錯，Node 24 的 `node:sqlite` 改為接受。`null`、bigint、Buffer、浮點數與長字串兩邊相同。
- **警告**：有印警告的版本（22.x）上，過濾程式寫在靜態 `import 'node:sqlite'` 的模組裡擋不住，這是反向自檢：模組載入時就已印出。先裝過濾、再以 `process.getBuiltinModule('node:sqlite')` 延後載入，就擋得住；用 esbuild 打包成和 `dist/cli.mjs` 相同的形狀（入口靜態 import 連線模組、連線模組第一次開連線時才載入）後同樣擋得住。另一個 `process.emitWarning` 的警告照常出現在 stderr。Node 24.23.0 根本不印 SQLite 的實驗性警告。

### 產品程式踩到的綁定差異（執行期偵測）

[`probe/bind-hook.mjs`](probe/bind-hook.mjs) 以 `--import` 預載，包住 better-sqlite3 的 `Statement` 的 `run`、`get`、`all`、`iterate`，記錄綁定 `undefined`、布林，以及具名參數物件裡 SQL 沒有用到的鍵。

- 執行方式與第六節相同，CI 五組 32 支腳本，全部 exit 0。
- 結果：6 筆，全部是 `undefined`，來自 2 處：`src/core/db/wiki.ts` 的 `INSERT INTO wiki_pages`（第 21 行）與 `INSERT INTO wiki_query_artifacts`（第 206 行），各 3 次，都是選填欄位沒給值。布林 0 筆、多給的鍵 0 筆。
- 反向自檢：同一個鉤子下故意綁 `undefined` 並多給一個鍵，記錄到 2 筆。
- 限制：只涵蓋測試走到的路徑。

### 對實作的影響

薄層在換驅動時保留 better-sqlite3 的綁定語意，不逐處修改呼叫端：

- 位置參數與具名參數的 `undefined` 都轉成 `null`。
- 每個 statement 開啟 `setAllowUnknownNamedParameters(true)`。
- 具名參數缺鍵時照舊拋錯。

這三項在 Task 3.1 實作並以單元測試鎖住。這樣測試沒走到的路徑也維持原行為，不會從「綁成 NULL」變成拋錯，也不會從「缺鍵拋錯」變成靜默寫入 NULL。

## 八、Go／Hold 結論（Task 1.3，2026-12-04）

**結論：Go**。2026-12-04 使用者看過本結論後選「Go（建議）」，依 TBD-2 方案 A 繼續 Phase 2～4。

| 判斷依據 | 第七節的結果 | 判定 |
| --- | --- | --- |
| FTS5 `trigram` 與 `bm25()`（recall 主路徑） | 22.16 起 PASS；22.13～22.15 不成立 | 成立，前提是下限 `>=22.16`（TBD-1 已修訂） |
| 跨程序鎖：`busy_timeout` 加 `BEGIN IMMEDIATE`（issue-33 租約、Daily 併發） | 等待、逾時與反向自檢全部和預期相同 | 成立 |
| 既有資料庫：v1.41.2 建立的 `sessions.db` | 直接讀寫、trigger 同步、`quick_check` ok，better-sqlite3 讀回一致 | 成立，不需要遷移 |
| 磁碟格式與連線預設值 | journal 模式、`foreign_keys`、雙引號字串、`LIKE` 全部相同 | 成立 |
| null-prototype row | JSON、`stableStringify`、`zod`、展開結果相同；產品程式不呼叫 row 的原型方法 | 成立 |
| CLI 輸出契約（SCN-004） | 延後載入加過濾只擋 SQLite 警告，打包後仍有效、其他警告照常輸出；Node 24 不印 | 成立，實作方式限定為延後載入 |
| 綁定差異 | `undefined`、具名參數多給或缺少的鍵，兩個驅動行為相反；全量測試下產品程式 2 處踩到 | 不阻擋：薄層保留 better-sqlite3 語意（Task 3.1） |
| 巢狀交易（第六節） | 全量測試下 0 次 | 不阻擋：`runTransaction` 遇巢狀拋錯（Task 2.2） |

殘餘風險與承接的 Task：

- 測試沒走到的路徑：綁定語意由薄層統一處理，不依賴呼叫端，所以未走到的路徑也維持原行為；巢狀交易在 Phase 2 仍用 better-sqlite3 時就會拋錯現形。分別由 Task 3.1、Task 2.2 的單元測試鎖住。
- 警告過濾比對警告類型與 `SQLite` 字樣：Node 24 不印這個警告，過濾變成無作用，不會誤擋其他警告。Task 3.2 的斷言同時檢查其他警告照常輸出。
- 最低版本只在本機以 22.16.0 執行檔實測：Task 3.5 把 CI 的最低版本 smoke 改成 22.16，之後每次提交都驗證。
- `verify.ts` 的完整性檢查維持開用即關（issue-14）；換驅動不改。
