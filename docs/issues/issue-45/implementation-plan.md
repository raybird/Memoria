# Issue 45 實作計畫：建立 `node:test` + `tsx` TypeScript 測試入口

## 前置分析與設計方案

### 1. 現況摘要（2026-12-04 實查）
- `package.json` 已有 `tsx` (`^4.20.4`)、`typescript` (`^5.9.2`)；`tsconfig.json` 目前設定 `"include": ["src/**/*.ts"]`、`"types": ["node"]`、`"module": "NodeNext"`。
- CI（`.github/workflows/ci.yml`）在 Node 22 上執行，`node:test` 與 `node:assert/strict` 為內建 API，無需安裝任何套件。
- 本機 `scripts/` 目前已有 7 支 `*-driver.mts` 搭配 `bash scripts/test-*.sh` 執行，顯示專案實務上已偏好用 TypeScript 寫邏輯斷言，但欠缺統一測試執行器與自動發現機制。

### 2. 設計方案（TBD-1～3 已於 2026-12-04 定案）
- **執行命令**：在 `package.json` 新增：
  ```json
  "test:unit": "node --import tsx --test \"tests/**/*.test.ts\""
  ```
  （若 Node 版本與路徑在 Windows/macOS/Linux glob 行為需統一，實作時先在 Node 22 實測確認 glob 展開行為。）
- **型別檢查**：
  - 方案 A（未採用）：`tsconfig.json` 的 `include` 維持 `src/**/*.ts`，另建 `tsconfig.test.json`（extends `./tsconfig.json`，`include: ["src/**/*.ts", "tests/**/*.test.ts"]`），由 `pnpm run check` 改執行 `tsc -p tsconfig.test.json --noEmit`（或同時跑兩者），確保 `src/` 建置設定乾淨且測試檔受嚴格型別檢查。
  - 方案 B（採用，TBD-1）：直接將 `tests/**/*.test.ts` 加入 `tsconfig.json` 的 `include`，`pnpm run check` 不變。
- **首支示範測試**（TBD-2）：新增一支獨立的 `*.test.ts`，挑 `scripts/pure-fn-driver.mts` 還沒測到的 `src/core` 純函式（優先看 `src/core/utils.ts`；不碰 SQLite 檔案、零外部環境變數依賴），同時驗證成功與失敗輸出行為；既有腳本不動。
- **CI 位置**（TBD-3）：`static` job（Node 22）在 build 之後加 `pnpm run test:unit` 步驟，不新增 job。
- **Node 版本邊界**：`node --test` 直接吃路徑萬用字元要 Node 21 起才支援，而 `engines.node` 是 `>=18`、CI 有 `node18-smoke` job。`test:unit` 只掛在 Node 22 的 job，不進 `node18-smoke`；本 issue 不改 `engines.node`。
- **與既有規範的關係**：`docs/agents/project.md` 的「不新增工具或 runtime 依賴（含測試框架）除非使用者要求」針對的是套件；`node:test` 是 Node 內建，不新增依賴。`AGENTS.md` 寫的「There is no unit-test framework」要在步驟 3 一併改寫。
- **打包隔離**：`scripts/build.mjs` 以 `src/cli.ts` 為單一 entryPoint，天然不會打包 `tests/`；驗證時仍以字串檢索確認測試檔未進入 `dist/cli.mjs`。

## 風險與首要驗證

引用 [README.md](./README.md#風險與首要驗證)：**風險為 Low**，依一般技術相依順序實作與驗證即可。

## 實作步驟

> `SCN-001`～`SCN-003` 已於 2026-12-04 核准，`TBD-1`～`TBD-3` 已定案（見 [README.md](./README.md)）。

1. ⏳ **步驟 1：建立測試入口與型別檢查設定**（對應 `SCN-001`）
   - 相依：驗收劇本與 `TBD-1` 核准。
   - 產出：`package.json` 新增 `test:unit`、`tsconfig` 納入測試目錄檢查。
   - 完成判準：`pnpm run check` 與 `pnpm run test:unit` 在乾淨環境（不帶外部 `MEMORIA_*` / `LIBSQL_URL` 環境變數）可正確啟動。
2. ⏳ **步驟 2：撰寫首支示範 `*.test.ts` 並驗證紅綠燈行為**（對應 `SCN-001`、`SCN-002`）
   - 相依：步驟 1、`TBD-2` 核准。
   - 產出：`tests/` 內首支純函式 `*.test.ts`。
   - 完成判準：故意破壞一條斷言時 `pnpm run test:unit` 回傳非 0 且印出明確測試名與 diff（紅燈）；還原後全部通過（綠燈）。
3. ⏳ **步驟 3：接入 CI、驗證打包隔離與更新常青文件**（對應 `SCN-003`）
   - 相依：步驟 2、`TBD-3` 核准。
   - 產出：`.github/workflows/ci.yml`、`AGENTS.md`、`docs/agents/project.md` 更新。
   - 完成判準：`pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run test:unit`、`bash scripts/test-pure-functions.sh`、`bash scripts/test-smoke.sh` 全數以 0 結束，且 `dist/cli.mjs` 不含測試標記字串。

## 使用方式對照

| 情境 | 變更前 | 變更後 |
| --- | --- | --- |
| 跑全部純函式／新模組單元測試 | `bash scripts/test-pure-functions.sh` | `pnpm run test:unit`（自動執行所有 `tests/**/*.test.ts`） |
| 單跑某一支測試檔 | 需拆寫獨立 `.sh` | `node --import tsx --test tests/<name>.test.ts` |
| 跑既有端到端／非侵入契約測試 | `bash scripts/test-*.sh` | 不變（沿用既有腳本） |

## 測試策略

| 驗收編號 | 測試層級與策略 |
| --- | --- |
| SCN-001 | CLI/Runner 實測：執行 `pnpm run test:unit` 與 `pnpm run check`，確認零新增 `package.json` 依賴 |
| SCN-002 | 變異驗證：臨時注入失敗斷言確認退出碼非 0 與錯誤訊息可讀，隨後還原 |
| SCN-003 | 回歸與靜態檢查：CI workflow 檢視、`pnpm run build`、`dist/cli.mjs` 內容隔離檢查與既有 smoke 測試全綠 |

## 檢查清單
- [ ] 未新增任何 runtime 或 dev 測試框架套件
- [ ] `pnpm run check` 涵蓋 `src/` 與新測試目錄
- [ ] `pnpm run test:unit` 在乾淨環境全綠
- [ ] `.github/workflows/ci.yml`、`AGENTS.md`、`docs/agents/project.md` 已同步更新
- [ ] 既有 `scripts/test-*.sh` 未被破壞
