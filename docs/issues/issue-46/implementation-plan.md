# Issue 46 實作計畫：以 `node:sqlite` 取代 `better-sqlite3`

> 本 issue 分級為 **Large**、風險為 **High**。依 `docs/AGENTS.md`，下列高階 Phase 與首要驗證均待 [README.md](./README.md) 之 `TBD-1`～`TBD-3` 決策與 `SCN-001`～`SCN-004` 核准後，再以 `decompose` 細化為可執行 Task。

## 風險與首要驗證

引用 [README.md](./README.md#風險與首要驗證)：**風險為 High**，首要驗證為 **Phase 1 相容性探測（Spike）**，在動到任何核心持久化程式碼前，先驗證全部 SQLite 契約與 `ExperimentalWarning` / `engines.node` 邊界。

## 高階 Phase 規劃（待核准後由 `decompose` 細化）

### Phase 1：契約盤點與 `node:sqlite` 相容性探測（首要風險驗證）
- **對應驗收**：`SCN-001`、`SCN-004`
- **相依**：`TBD-1`、`TBD-2` 與 `SCN-001` 核准。
- **產出**：
  1. 全 repo `better-sqlite3` API 用法完整清冊（`pragma`、`transaction`/`.immediate()`、巢狀交易、`open`、`readonly`、`fileMustExist`、`SQLITE_BUSY` 錯誤碼、測試腳本引用點）。
  2. 可重跑探測腳本與實測報告：驗證 FTS5 `trigram` + `bm25()`、WAL、`busy_timeout = 5000` + `BEGIN IMMEDIATE` 雙進程競爭、`null`-prototype row 相容性、以及 `ExperimentalWarning` 對 CLI stderr 的影響。
  3. 基於證據的 Go / Hold 結論（寫入 `technical-analysis.md`）。
- **完成判準**：6 項底層契約皆有可重跑實測輸出；若任一項不成立或阻礙 CLI 契約，明確建議 Hold（退回方案 C 僅做薄層收斂）並回報使用者。

### Phase 2：`src/core/db/` 連線與交易薄層收斂（行為不變前置重構）
- **對應驗收**：`SCN-002`（前置）
- **相依**：Phase 1 完成且結論為 Go（或選擇先收斂薄層）。
- **產出**：統一內部 `DbConnection` 型別、`openDb()`、`runTransaction(db, mode, fn)` 與 `pragma` 呼叫收斂，移除業務檔對 `better-sqlite3` 型別與專屬語法糖的直接耦合。
- **完成判準**：在仍使用既有驅動的情況下，變更前後全套 CI 測試組全綠（等價重構證據）。

### Phase 3：切換至 `node:sqlite`、移除 `better-sqlite3` 與更新測試／打包腳本
- **對應驗收**：`SCN-002`、`SCN-003`、`SCN-004`
- **相依**：Phase 2 完成、`TBD-1` 與 `SCN-002`～`SCN-004` 核准。
- **產出**：
  1. `connection.ts` / `schema.ts` / `verify.ts` 切換至 `node:sqlite` (`DatabaseSync`)。
  2. `package.json` 更新 `engines.node` 並移除 `better-sqlite3` / `@types/better-sqlite3`；`scripts/build.mjs` 移除 `external: ['better-sqlite3']`；`scripts/package-release-artifacts.sh` 移除 native module 打包檢查。
  3. 更新 15+ 支測試腳本中直接 `require('better-sqlite3')` 的斷言段。
- **完成判準**：`pnpm run check`、`pnpm run build`、CI 全 5 組（`core`、`adapters`、`wiki`、`http-mcp`、`repo`）全綠；既有 v1.41.x DB 直接可讀寫；CLI `--json` stdout 與 stderr 符合 `SCN-004`。

### Phase 4：無編譯工具鏈安裝驗證與常青文件同步
- **對應驗收**：`SCN-003`
- **相依**：Phase 3 完成、`TBD-3` 確認。
- **產出**：
  1. 通過 `scripts/test-npm-install.sh`、`scripts/test-no-clone-install.sh` 與無 `g++`/`make` 環境安裝驗證。
  2. 同步 `README.md`、`README.zh-TW.md`、`SPEC.md`（含補齊 §119 過時跨進程限制描述）、`docs/INSTALL.md`、`docs/OPERATIONS.md`、`AGENTS.md`、`CHANGELOG.md`。
- **完成判準**：`pnpm run release:docs-check` 通過、安裝包無 `better-sqlite3` 且於乾淨目標 Node 環境 smoke 通過。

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
| SCN-003 | 打包與安裝契約：`pnpm run build`、`test-npm-install.sh`、`test-no-clone-install.sh`、無 C++ 工具鏈環境驗證 |
| SCN-004 | CLI 輸出契約：驗證主要 `--json` 命令 stdout 解析與 stderr 潔淨度 |

## 檢查清單
- [ ] Phase 1 探測報告與 Go / Hold 結論已記錄並獲使用者確認
- [ ] `engines.node` 升級門檻與 semver 策略已拍板
- [ ] 既有 v1.41.x SQLite 檔案無損相容
- [ ] CI 5 大測試組與安裝測試全綠
- [ ] 常青文件與 `SPEC.md` 過時跨進程敘述已同步
