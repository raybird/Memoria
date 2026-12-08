# Issue 46 - 評估並規劃以 Node 原生 `node:sqlite` 取代 `better-sqlite3`（消除 C++ Native Addon 發行依賴）

## 文件清單
- [requirement-analysis.md](./requirement-analysis.md)
- [technical-analysis.md](./technical-analysis.md)
- [implementation-plan.md](./implementation-plan.md)

## 概述

目前 Memoria 已透過 `esbuild` 將整個 CLI、HTTP API 與離線 Web 工作台打包為單一 `dist/cli.mjs`（1.3 MB），但核心唯一的原生依賴 `better-sqlite3` 仍是 C++ native addon（`scripts/build.mjs` 標記為 `external`）。這造成兩項長期發行摩擦：
1. 外部使用者透過 `npm install -g @raybird.chen/memoria` 在不同 Node 主版本（18 / 20 / 22 / 24）或缺少預編譯 binary 的環境下，容易卡在 `node-gyp` / `python3` / `make` / `g++` 編譯階段。
2. 獨立安裝包（`scripts/package-release-artifacts.sh`）與 Docker 映像都必須額外搬運對應平台與 Node ABI 的 `node_modules/better-sqlite3`。

此外，2026-12-04 實查程式碼確認：原先在 `SPEC.md` §119 記載為「v1 已知限制」的跨進程並發寫入，`repo sync` 租約與 Daily 筆記併發已於 [issue-33](../issue-33/README.md) 實作（`src/core/db/git-sync-lease.ts`、`git_sync_leases` 表、`BEGIN IMMEDIATE`、`SQLITE_BUSY_TIMEOUT_MS = 5000`）。本 issue 聚焦於**驗證並規劃以 Node 原生 `node:sqlite`（`DatabaseSync`）取代 `better-sqlite3`**，確保既有的跨進程交易語意、FTS5 `trigram` 檢索與零回歸相容性成立，`SPEC.md` 過時的跨進程陳述已於 2026-12-04 另行修正（TBD-3），不在本 issue 範圍。

不做：
- 不改變 SQLite 檔案格式與 30 張表（29 張一般表與 1 張 FTS5 虛擬表）之 schema（既有 `~/.memoria/.memory/sessions.db` 必須直接相容可讀寫）。
- 不改變任何 CLI 命令名稱、旗標、JSON 回應結構或 HTTP API 契約。
- 在風險探測（Phase 1）尚未取得相容性證據且關鍵決策（TBD-1～3）尚未核准前，不直接移除 `better-sqlite3`。

## 現況

**現行 review**: review-1774a88.md

| 外部狀態 | 查證命令 | 上次結果 | 查證日期 |
| --- | --- | --- | --- |
| 草稿 PR #2（只用來跑 CI） | `gh pr view 2 --json state,isDraft,headRefOid` | OPEN、draft、head 1774a88；CI run 47991151153 第 1 輪 http-mcp 向量 ingest 偶發失敗，重跑後 10 個 job 全綠 | 2026-12-08 |

## 快速導覽

### 當前流程
`package.json` 依賴 `better-sqlite3`（C++ native addon）→ `scripts/build.mjs` 將其排除於 bundle 之外 → 安裝／獨立發布包皆須綁定平台與 Node ABI 的 `better-sqlite3` binary。

### 遷移後流程（目標態，待 Phase 1 探測與 TBD 核准）
`src/core/db/` 透過薄型 SQLite 封裝呼叫 Node 內建 `node:sqlite`（`DatabaseSync`）→ `dist/cli.mjs` 不再外部依賴任何 native addon → `npm install -g` 與獨立安裝包達成零 C++ 編譯依賴的純 JS 交付。

## 關鍵差異

| 項目 | 變更前 (`better-sqlite3`) | 變更後 (`node:sqlite`，目標態) |
| --- | --- | --- |
| Runtime 依賴 | `better-sqlite3`、`commander`、`zod`（含 C++ native addon） | `commander`、`zod`（純 JS，零 native addon） |
| 最低 Node 版本需求 | `>=18` | `>=22.16`（TBD-1，major bump） |
| 交易呼叫方式 | 27 處直接呼叫 `db.transaction(fn)` / `.immediate()` | 透過統一 helper 封裝 `BEGIN` / `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` |
| Row 物件原型 | 一般 `Object` | `node:sqlite` 預設回傳 `Object.create(null)`（需確認是否轉普通物件或全面相容） |
| 獨立安裝包內容 | 需打包 `node_modules/better-sqlite3`（綁平台與 ABI） | 不需打包任何 native module |

## 涉及檔案

```text
src/core/db/
├── connection.ts          # 可改：連線建立、pool、busy_timeout 與 transaction helper
├── schema.ts              # 可改：initDatabase 改走統一連線封裝
├── verify.ts              # 可改：唯讀獨立連線開啟與跨進程快取防線驗證
└── *.ts (9 個型別引用檔)   # 可改：import type 改指內部 DbConnection 型別
src/core/recall-vector.ts  # 檢核：NOT INDEXED 與 FTS5/libSQL 互動註記與行為不變
src/cli.ts                 # 可改：入口只抑制 SQLite 的 ExperimentalWarning（TBD-1）
src/cli/preflight.ts       # 可改：Node 版本檢查由 18 改為 22.16
install.sh                 # 可改：Node 版本檢查由 18 改為 22.16
.github/workflows/ci.yml   # 可改：node18-smoke 改為最低支援版本 22.16 的 smoke
Dockerfile                 # 可改：基底 node:22-slim，pnpm install 時會編譯 better-sqlite3
scripts/
├── build.mjs              # 可改：移除 external: ['better-sqlite3']
├── package-release-artifacts.sh  # 可改：移除 better-sqlite3 產物搬運與檢查
└── test-*.sh / *-driver.mts (15+ 檔) # 可改：直接 require('better-sqlite3') 的檢查段改用 node:sqlite 或共用 helper
package.json               # 可改：更新 engines.node、移除 better-sqlite3 與 @types/better-sqlite3
SPEC.md / README*.md / docs/INSTALL.md / docs/OPERATIONS.md / AGENTS.md  # 常青文件同步（Node 版本門檻與安裝說明）
skills/memoria-memory-sync/scripts/
├── build-mcp-bridge-payload.mjs  # 可改：改用 node:sqlite（TBD-4）
└── update-mcp-sync-state.mjs     # 可改：改用 node:sqlite（TBD-4）
skills/memoria-vector/     # 不可觸及：外部 libSQL 語意檢索 helper 不屬本 issue 範圍
```

## Gherkin 驗收劇本

```gherkin
Feature: 以 Node 原生 node:sqlite 取代 better-sqlite3 並維持完整契約相容

  @SCN-001
  Scenario: 相容性探測確認 node:sqlite 滿足 Memoria 全部 SQLite 契約
    Given Node 22.16 以上（本機與 CI 的 Node 22）
    When 執行相容性探測腳本驗證 FTS5 trigram、bm25()、WAL、busy_timeout、BEGIN IMMEDIATE 跨進程原子搶鎖與 null-prototype row 行為
    Then 所有探測項目皆通過並留存可重跑證據
    And 明確記錄 ExperimentalWarning 狀態與對 --json / stderr 契約的影響

  @SCN-002
  Scenario: 遷移後核心記憶、Git-Aware、Wiki 與跨進程租約行為零回歸
    Given 一個既有 v1.41.x schema 建立的 sessions.db
    When 切換至 node:sqlite 並執行 CI 全部測試組（core、adapters、wiki、http-mcp、repo）
    Then 舊資料庫無需重建即可直接讀寫與通過 verify
    And 所有 CI 測試組全數通過，包含 issue-33 跨進程 repo sync 租約與 Daily 併發測試

  @SCN-003
  Scenario: 建置與發行產物不再依賴 better-sqlite3 native addon
    Given 已移除 package.json 與 scripts/build.mjs 的 better-sqlite3 依賴
    When 執行 pnpm run check、pnpm run build、scripts/test-npm-install.sh 與 scripts/test-no-clone-install.sh
    Then dist/cli.mjs 與獨立發布包不含 better-sqlite3
    And 在無編譯工具鏈（無 python3/make/g++）的目標 Node 環境可安裝並通過 smoke 驗證
    And 隨套件發布的 build-mcp-bridge-payload.mjs 與 update-mcp-sync-state.mjs 在沒有 better-sqlite3 的安裝中照常產出 payload 與推進同步游標，stderr 不含 SQLite ExperimentalWarning

  @SCN-004
  Scenario: CLI 輸出契約不受 ExperimentalWarning 污染
    Given 在 Node 22.16 以上執行 memoria CLI
    When 執行 memoria recall --json、memoria brief 與 memoria repo status --json
    Then stdout 為合法 JSON（或預期文字格式）且 stderr 不含 SQLite ExperimentalWarning
    And 其他 Node 警告照常輸出到 stderr，不被一併抑制
```

## Gherkin 核准紀錄
- **核准 commit**: 60f7c6b497f99ebc49c436da19424883c8b7569f
- **核准來源**: 2026-12-04 使用者看過 SCN-001～004 的清單（含 TBD-1 定案後改寫的 SCN-001、SCN-004）後選「全部核准（建議）」，涵蓋 SCN-001、SCN-002、SCN-003、SCN-004。2026-12-04 依 TBD-4 修訂 SCN-003（補技能腳本一行），使用者看過修訂文字後選「核准（建議）」，重新核准 SCN-003。2026-12-04 依 TBD-1 修訂（Node 下限改為 22.16）改寫 SCN-001、SCN-004 的 Given，使用者看過修訂文字後選「>=22.16（建議）」，重新核准 SCN-001、SCN-004。

全部 Scenario 於 2026-12-04 核准

## 重構步驟概要
1. ✅ **Phase 1（首要風險驗證）：`node:sqlite` 契約探測與 Go／Hold**（Task 1.1～1.3，對應 SCN-001）
2. ✅ **Phase 2：收斂 `src/core/db/` 連線與交易薄層，行為不變**（Task 2.1～2.2，支援 SCN-002）
3. ✅ **Phase 3：切換至 `node:sqlite`、移除依賴、遷移腳本**（Task 3.1～3.6，對應 SCN-002、SCN-004）
4. ✅ **Phase 4：無編譯工具鏈安裝驗證與常青文件同步**（Task 4.1～4.3，對應 SCN-003）

Task 的範圍、相依與完成判準見 [implementation-plan.md](./implementation-plan.md)。

## 風險與首要驗證

- **最大風險**：(1) `node:sqlite` 與 `better-sqlite3` 在交易包裝（27 處 `.transaction()` / `.immediate()`）、`timeout` / `busy_timeout` 跨進程鎖行為、`verify.ts` 連線快取防線、`null`-prototype row 序列化與 `ExperimentalWarning` stderr 輸出上的細微差異導致隱性回歸；(2) 調升 `engines.node`（目前為 `>=18`）屬於對既有使用者的破壞性版本需求變更。
- **風險等級與理由**：High — 牽動整個系統的唯一真相來源持久化引擎（30 張表）、跨進程同步原子性、全套 36 支測試與 npm / 獨立安裝包發行契約。
- **首要驗證**：建立獨立相容性探測（Phase 1 Spike），在不修改產品主路徑的前提下，於目標 Node 版本實測：FTS5 `trigram` + `bm25()`、WAL、`PRAGMA busy_timeout = 5000` + `BEGIN IMMEDIATE` 雙進程競爭、`Object.create(null)` row 在 `zod`/JSON/UI 的相容性，以及 `ExperimentalWarning` 出現條件與抑制方式。
- **選擇理由**：任何一項底層契約不成立（例如 `ExperimentalWarning` 無法在 Node 22 乾淨處理、或跨進程鎖退化）都會直接決定要「立即遷移」還是「延後至 Node 24 LTS 成為最低支援版本」，屬於最能一次降低最大風險的契約探測。
- **完成證據**：可重跑的探測腳本與輸出紀錄，逐項對照 6 項底層能力通過／受限結果，並據此形成 Go / Hold 決策。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
| --- | --- | --- | --- |
| TBD-1 | 最低支援 Node 版本門檻：`>=22.13`（需評估 Node 22 下 `ExperimentalWarning` 處理方式，本機 22.20.0 與 22.23.2 都會印）或直接對齊 `>=24`（Node 24 下 `node:sqlite` 的穩定度與警告本機沒有 Node 24、未實查，Phase 1 確認）。Node 18 與 20 都已過官方維護期，Node 20 根本沒有 `node:sqlite`；兩者都是調升 `engines.node`，屬 major bump | 已解決（2026-12-04 使用者選「>=22.13＋抑制警告」）：`engines.node` 調為 `>=22.13`（major bump），CLI 入口只抑制 SQLite 的 ExperimentalWarning、其他警告照常輸出，由 SCN-004 驗證；本機、CI、Dockerfile 與下游容器維持 Node 22，Node 22 停止維護（2027-04）時再調到 24。代價：Node 18、20 使用者要先升級，且抑制方式綁著 Node 22 的警告文字，Phase 1 要確認可行；2026-12-04 依 Task 1.2 探測修訂為 `>=22.16`（使用者選「>=22.16」）：`node:sqlite` 在 22.13～22.15 沒有編入 FTS5，recall 索引與既有資料庫都無法使用，`isOpen` 要 22.15、`timeout` 選項要 22.16；22.16.0 起核心契約全部通過，SCN-001、SCN-004 的 Given 跟著改為 22.16 並重新核准。修訂的代價：22.13～22.15 的使用者也要升級 | 影響 `SCN-001`、`SCN-003`、`SCN-004`、`package.json` 與是否發佈 `v2.0.0` |
| TBD-2 | 實作策略選擇：方案 A「先做 Phase 1 探測，通過後直接以 `node:sqlite` 取代 `better-sqlite3`」（建議，維持單一實作零維護負擔），或方案 B「抽象雙後端 adapter 讓兩者並存一段過渡期」 | 已解決（2026-12-04 使用者選「A＋探測不過就暫停」）：採方案 A，Phase 1 探測過關後直接以 `node:sqlite` 取代 `better-sqlite3`，不做雙後端；任一探測項目不成立時暫停遷移、退回方案 C（只收斂連線與交易薄層）並回報使用者。代價：探測過關後就沒有 better-sqlite3 可退，回歸要靠 Phase 2 等價重構與全套 CI 守住 | 影響 Phase 2～3 架構與 `technical-analysis.md` 選型拍板 |
| TBD-3 | `SPEC.md` §119 過時的跨進程限制陳述（已於 `issue-33` 實作）是否在本 issue 順手同步，或另做單獨文件微調先行修正 | 已解決（2026-12-04 使用者選「現在另外改」）：`SPEC.md:119` 已改寫為 issue-33 之後的行為（租約讓第二個程式等待 `MEMORIA_REPO_SYNC_WAIT_MS` 後回 `repository_sync_busy`），與本次決策紀錄同一個提交，Phase 4 不再包含這項。代價：無，只改一行文件 | 影響 Phase 4 常青文件範圍 |
| TBD-4 | 隨 npm 套件發布的 `skills/memoria-memory-sync/scripts/build-mcp-bridge-payload.mjs` 與 `update-mcp-sync-state.mjs` 直接 import `better-sqlite3`，原本的涉及檔案與盤點都沒列；移除依賴後兩支會載入失敗，doctor 指示的向量補齊流程跟著斷（decompose 時發現） | 已解決（2026-12-04 使用者選「納入本 issue 一起改」）：兩支改用 `node:sqlite`，套用同一個只抑制 SQLite 警告的做法；SCN-003 補一行並重新核准，涉及檔案補上兩支。代價：範圍多兩支腳本，`test-repo-promotion.sh` 已有呼叫可當回歸 | 影響 `SCN-003`、涉及檔案 |
| TBD-5 | [review-17a399f.md](./review-17a399f.md) 的建議 S-1～S-3、N-1～N-7 要不要處理 | 已解決（2026-12-08 使用者逐項選建議答案）：S-1 測試 helper 補 busy timeout、S-2 CLI 在 22.16 以下印出寫明門檻的錯誤、N-1＋N-5 刪死碼並讓測試 helper 重用技能那份、N-2 交易擋 Promise、N-3＋N-4 補測試，都隨 M-1 在 Task 4.3 修正；S-3 在 plan 補記 CI 失敗型態，測試前提的不穩定另開 issue-48。N-6（`install.sh` 讀到非數字版本時判斷落入通過）與 N-7（Node 24 的 `node:sqlite` 接受布林綁定，比 better-sqlite3 寬鬆）不修：前者 `node -p` 實際不會回非數字，後者不是回歸，core 沒有綁布林（bind-hook 0 筆） | 影響 Task 4.3 範圍；N-6、N-7 維持現狀 |
| TBD-6 | review-1774a88.md 的建議：S-4 文件寫「另開 issue-48」但 issue-48 尚未建立；N-8 沒有自動化測試鎖住 `loadSqlite` 會先檢查 Node 版本 | 已解決（2026-12-08 使用者選建議答案）：S-4 於 issue-46 合併後在 main 以 new-issue 建立 issue-48（追蹤：[issue-48](../issue-48/README.md)，2026-12-08 已建立），分支與 PASS 不動；N-8 不修，記在這裡：CI 沒有舊版 Node，版本檢查由單元測試鎖住判斷本身、以 Node 18.18.2／20.12.2／20.19.2 的手動實測證明 CLI 會印出門檻，拿掉 `loadSqlite` 裡那一行呼叫不會讓自動測試失敗 | issue-48 合併後建立；N-8 維持現狀 |

## Timeline

| 日期 | 異動 |
| --- | --- |
| 2026-12-04 | 依 Memoria 技術評估建議 2 建立 issue 草案與分析／計畫文件；實查確認 `repo sync` 跨進程鎖已於 `issue-33` 完成，本 issue 聚焦 `node:sqlite` 遷移評估與規劃；待確認 TBD-1～3 並核准 Phase 1 探測與驗收劇本 |
| 2026-12-04 | 盤點核對：表數更正為 30 張、測試腳本 36 支、腳本直接載入 better-sqlite3 為 15 處；新增 db.open 在 node:sqlite 是方法、會讓連線池判斷靜默失效，src 沒有 db.pragma 呼叫，Dockerfile 列入涉及檔案（細節見技術分析第五節） |
| 2026-12-04 | TBD-1 定案：最低支援 Node 22.13，CLI 只抑制 SQLite 的實驗性警告；SCN-001、SCN-004 的 Given 改寫成 Node 22.13 以上，SCN-004 補其他警告照常輸出 |
| 2026-12-04 | TBD-2 定案採方案 A，探測不過就暫停並退回方案 C；TBD-3 定案 SPEC.md 跨進程陳述另行修正，已在同一個提交改好 |
| 2026-12-04 | SCN-001～004 核准，待以 decompose 把 Phase 細化為 Task |
| 2026-12-04 | decompose 發現兩支技能腳本也載入 better-sqlite3，TBD-4 定案納入本 issue；SCN-003 補一行後重新核准（前一個核准基線 ce70c48）；涉及檔案補 CLI 入口、Node 版本檢查與 CI；Phase 1～4 拆為 Task |
| 2026-12-04 | Task 1.1 完成：API 用法清冊寫入技術分析第六節；產品程式沒有依 busy 錯誤碼分支，Task 2.2 改為只收斂交易並加巢狀防線；CI 五組下實測沒有巢狀交易 |
| 2026-12-04 | Task 1.2 探測：Node 22.13～22.15 的 node:sqlite 沒有 FTS5，TBD-1 下限修訂為 22.16，SCN-001、SCN-004 的 Given 改寫後重新核准（前一個核准基線 76cf7e0）；Node 24 不再印 SQLite 實驗性警告 |
| 2026-12-04 | Task 1.3：使用者看過探測結論後選 Go，繼續 Phase 2～4（結論見技術分析第八節）；Phase 1 完成 |
| 2026-12-04 | Phase 2 完成：Task 2.1 連線統一由 `openDb` 建構、DB 模組改用 `DbConnection` 型別；Task 2.2 交易統一經 `runTransaction`，巢狀交易改為拋錯；仍用 better-sqlite3，前後 32 支腳本全綠 |
| 2026-12-04 | Task 3.1 完成：連線層改接 `node:sqlite`，綁定語意與連線池行為以單元測試先紅後綠鎖住；提前跑的 32 支腳本中 4 支因 SQLite 實驗性警告混進 JSON 失敗（Task 3.2 處理），`test-vector-recall` SCN-002 的偶發失敗查明是 libSQL 近似索引所致、與驅動無關 |
| 2026-12-08 | Task 3.2 完成：載入 `node:sqlite` 前只過濾 SQLite 的實驗性警告（裝在連線層，涵蓋 CLI、serve 與直接引用 core），smoke 新增 stderr 斷言並先紅後綠；32 支腳本全綠 |
| 2026-12-08 | Task 3.3 完成：測試腳本與 driver 經共用 helper `scripts/lib/sqlite.cjs` 改用 `node:sqlite`，32 支腳本全綠；以 helper 層的讀寫變異確認 19 支用到它的腳本沒有假綠 |
| 2026-12-08 | Task 3.4 完成：兩支技能腳本經同目錄的 `sqlite.mjs` 改用 `node:sqlite`，`test-mcp-e2e.sh` 新增無 better-sqlite3 環境的產出 payload 與推進游標測試並先紅後綠 |
| 2026-12-08 | Task 3.5 完成：移除 better-sqlite3 依賴，`engines.node`、preflight 與 `install.sh` 門檻改為 22.16（兩者都先紅後綠），打包改為禁止 better-sqlite3，CI 最低版本 job 改為 Node 22.16.0 並加跑單元測試 |
| 2026-12-08 | Task 3.6 本機部分完成：1.41.2 寫入的資料庫由新版直接讀寫，verify 通過、stats／recall／brief 一致；本機全量回歸 37 項全綠；待推送後的 GitHub Actions |
| 2026-12-08 | 推送分支並開草稿 PR #2，只用來觸發 CI（CI 只在 main 與 PR 上跑，使用者選擇此方式）；Task 4.2 完成：常青文件與 CHANGELOG 同步 Node 22.16 與 `node:sqlite` |
| 2026-12-08 | Task 3.6 完成：PR #2 的 CI run 47985729364 全部 job 綠（http-mcp 的已知向量 ingest 偶發失敗重跑後通過），Phase 3 結束 |
| 2026-12-08 | Task 4.1 完成：沒有編譯工具鏈的 `node:22-slim` 容器內，npm 與 no-clone 兩條路線都能安裝、smoke 通過，技能腳本產出 payload 並推進游標，stderr 不含 SQLite 警告；Phase 4 結束，13 個 Task 全部完成 |
| 2026-12-08 | 完整範圍獨立審查 [review-17a399f.md](./review-17a399f.md)：RETURN TO execute-task，MUST FIX M-1 技能腳本的 SQLite 連線沒有 busy timeout（舊版預設等 5000 毫秒）；回填核准 commit 60f7c6b |
| 2026-12-08 | 使用者決定審查建議的處理方式（TBD-5）；Task 4.3 完成：技能腳本與測試 helper 補 busy timeout（先紅後綠＋變異）、CLI 在舊 Node 印出寫明 22.16 的錯誤、交易擋 Promise、刪死碼、補測試；全量回歸 44 項與 Node 22.16.0 通過 |
| 2026-12-08 | 增量覆審 review-1774a88.md：PASS（M-1 與決定修的建議都已修好）；使用者決定 S-4 合併後建 issue-48、N-8 記入待確認（TBD-6）；PR #2 的 CI run 47991151153 重跑後全綠；狀態改為已完成，待合併 |

---
**建立日期**: 2026-12-04  
**分級**: Large  
**風險**: High\
**狀態**: 已完成
