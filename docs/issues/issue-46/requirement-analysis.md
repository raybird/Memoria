# Issue 46 需求分析：消除 `better-sqlite3` Native Addon 發行依賴

- **分析日期**：2026-12-04

## 需求描述

Memoria 定位為輕量、本機優先、1 分鐘可掛上任何 Coding Agent 的持久記憶層。目前所有 TypeScript 業務邏輯與本機 Web 工作台皆已由 `esbuild` 打包為單一 `dist/cli.mjs`（1.3 MB），唯獨 SQLite 驅動仍依賴 C++ native addon `better-sqlite3`。

本次需求目標是評估並規劃以 Node.js 內建的 `node:sqlite`（`DatabaseSync`）取代 `better-sqlite3`，讓 Memoria 成為**零 C++ 編譯依賴的純 JS 單檔工具**，同時確保現有資料相容性、跨進程並發安全與所有契約測試零回歸。

## 現況分析（2026-12-04 程式碼實查）

1. **`better-sqlite3` 使用面盤點**
   - **Runtime 實例化（3 處）**：
     - `src/core/db/connection.ts`：`withDb()` 連線池（區分 `ro:` / `rw:`、`fileMustExist`、`timeout: SQLITE_BUSY_TIMEOUT_MS` 即 5000ms）。
     - `src/core/db/schema.ts`：`initDatabase()` 初始化與 migration 執行。
     - `src/core/db/verify.ts`：獨立唯讀連線驗證，並註明需避開 `better-sqlite3` 跨進程連線狀態快取問題。
   - **型別引用（9 處）**：`redact.ts`、`git-promote.ts`、`memory-attributes.ts`、`brief.ts`、`prune-export.ts`、`git-repo.ts`、`git-scan.ts`、`memory-browser.ts`、`recall.ts` 均僅使用 `import type Database from 'better-sqlite3'`。
   - **交易呼叫（27 處）**：散布於 `src/core/db/` 各模組，使用 `better-sqlite3` 特有的 `db.transaction(() => { ... })()` 與 `db.transaction(() => { ... }).immediate()`（特別是 `src/core/db/git-sync-lease.ts` 用 `.immediate()` 確保跨進程 `repo sync` 租約原子搶鎖）。
   - **建置與發行腳本**：
     - `scripts/build.mjs:19` 將 `better-sqlite3` 設為 `external`。
     - `scripts/package-release-artifacts.sh:118,151` 檢查並打包 `node_modules/better-sqlite3`。
     - `package.json` 宣告 `engines.node: ">=18"`、`dependencies["better-sqlite3"]: "^11.8.1"`、`pnpm.onlyBuiltDependencies: ["better-sqlite3", "esbuild"]`。
   - **測試腳本（15+ 處）**：多支 `scripts/test-*.sh` 與 `*-driver.mts` 直接以 `require('better-sqlite3')` 或 `import Database from 'better-sqlite3'` 查詢驗證 DB 狀態。

2. **跨進程並發保護現況（實查釐清）**
   - `SPEC.md` §119 停留在舊基線（`v1.31.1`），仍註記跨進程並發為 v1 限制。
   - 實查 `docs/issues/issue-33/README.md` 與 `src/core/db/git-sync-lease.ts` 確認：**`repo sync` 跨進程租約與 `syncDailyNote` 併發寫入已在 `issue-33` 實作並納入測試**，且 `connection.ts` 已明確設定 `SQLITE_BUSY_TIMEOUT_MS = 5000`。
   - 因此本 issue 不需重做跨進程租約，但遷移驅動時**必須 100% 保留 `issue-33` 的原子搶鎖與 busy timeout 保障**，`SPEC.md` 過時段落已於 2026-12-04 另行修正（TBD-3）。

## 問題點總結

1. **安裝脆弱性**：外部使用者在較新 Node 版本、非主流架構或缺乏 `python3 / make / g++` 的環境安裝 `@raybird.chen/memoria` 時，`better-sqlite3` 的 native prebuild 缺失會直接導致安裝失敗。
2. **發行包平台綁定**：獨立發布包因夾帶 `better-sqlite3` `.node` 二進位檔，必須綁定作業系統、CPU 架構與特定 Node ABI。
3. **版本升級門檻取捨未拍板**：`node:sqlite` 僅存在於較新 Node 版本（22.5+ 實驗引入，22.20.0 實測仍會印出 `ExperimentalWarning`），升級 `engines.node` 會影響仍停留在 Node 18 / 20 的使用者。

## 目標

1. 先透過低成本、零副作用的相容性探測（Phase 1）驗證 `node:sqlite` 是否完整滿足 Memoria 所有 SQLite 契約。
2. 在確認版本門檻（TBD-1）與實作策略（TBD-2）後，規劃無縫移除 `better-sqlite3`、達成純 JS 單檔交付的完整路線。
3. 確保既有 SQLite 檔案、FTS5 `trigram` 檢索、`issue-33` 跨進程租約與 `--json` / stderr 契約零回歸。
