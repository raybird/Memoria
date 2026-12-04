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
