# 審查報告
- 範圍：完整交付範圍（增量覆審）
- Reviewed BASE SHA：e242f6fe33001198834c97aa72cb8dbe608c75d4（`git merge-base main 1774a88` 為 76cf7e0，與上一份報告相同，BASE 沿用不變）
- Reviewed HEAD SHA：1774a88eaeb7d2747fac6ea73da84438dd7c3f11
- Reviewed patch-id：921a1ea7c962e6f89f547d89a69de9414741cf92（我用 `git diff e242f6f 1774a88 | git patch-id --stable` 重算，結果相同）
- 獨立 reviewer：Claude Code 隔離 subagent（general-purpose，不是原實作者，也不是上一輪的 reviewer 實例）
- 增量覆審：上一份報告 review-17a399f.md（RETURN TO execute-task）；增量範圍 17a399f..1774a88
- 核准基線：60f7c6b497f99ebc49c436da19424883c8b7569f。用 `git log -1 --format=%H -G '<核准來源樣式>' 1774a88 -- docs/issues/issue-46/README.md` 推導的結果相同。`git diff 60f7c6b 1774a88 -- README.md` 只動到 `## 現況`、核准 commit 回填、重構步驟的圖示、TBD-5、Timeline 與 `**狀態**`，Gherkin 區塊沒有任何改動，原核准仍然有效。

## 問題與風險

### MUST FIX
無。

### SHOULD FIX
- **S-4 文件說「另開 issue-48」，但 issue-48 不存在**（這是增量引入的）。
  - 位置：
    - `docs/issues/issue-46/implementation-plan.md:278`、`:346`
    - `docs/issues/issue-46/README.md:138`（TBD-5）
  - 查證結果：
    - 工作區、`origin/main` 的 `docs/issues/` 最大只到 issue-47。
    - 唯一的 worktree 裡也沒有 issue-48。
    - `gh issue view 48` 回「Could not resolve」。
  - 影響：
    - S-3 的處理方式是「本 issue 不修，交給 issue-48 追蹤」。追蹤項目不存在，這個不穩定就沒有人接手。
    - 1774a88 的 CI run 47991151153 第 1 輪又在 http-mcp 失敗（見下方 CI 狀態），等於近 4 次 run 有 3 次在同一個 job 失敗，追蹤更急迫。
  - 建議：交付前把 issue-48 開出來。
    - 開成 GitHub issue，或在 main／另一個分支建立 `docs/issues/issue-48`，都不會碰到本分支。
    - 若把 issue-48 文件提交到本分支，屬於記帳區段以外的檔案，本 PASS 會失效，需要再做一次增量覆審。
  - 不需要使用者決策：開 issue-48 是使用者 2026-12-08 已做的決定。

### NICE TO HAVE
- **N-8 沒有自動化測試鎖住「`loadSqlite` 會先檢查 Node 版本」**（增量引入）。
  - 位置：`src/core/db/connection.ts:55`。
  - 單元測試（`tests/connection.test.ts:187-197`）只直接測 `assertSupportedNodeVersion`。
  - 變異實測：拿掉第 55 行的呼叫後，`tests/connection.test.ts` 17 項仍全過。CLI 在舊 Node 上的訊息只有手動證據（plan Task 4.3，我也重現了）。
  - CI 沒有舊版 Node，回歸風險低。要補的話，可以把版本字串改成 `loadSqlite` 的參數，或在 smoke 用一支假 `process.versions` 的小程式驗證。

## 已查核維度

### 上一份報告的發現逐項確認

**M-1：已修好，修到根因**
- `skills/memoria-memory-sync/scripts/sqlite.mjs:22,26` 的 `openDatabase` 加了 `timeout: BUSY_TIMEOUT_MS`（5000，與 core 的 `SQLITE_BUSY_TIMEOUT_MS` 及 better-sqlite3 的預設值相同）。我實測 `PRAGMA busy_timeout` 回 5000。
- 新測試 `scripts/test-mcp-e2e.sh:110-142`：另一個程序以 `BEGIN EXCLUSIVE`／`BEGIN IMMEDIATE` 持鎖 1.5 秒時，build 腳本與 update 腳本分別都要成功。
  - 資料庫是 rollback journal，core 沒有設 WAL，所以 EXCLUSIVE 確實會擋住讀取者，這個案例有在測東西。
- 我的變異實測：
  - `timeout: 0`：exit 1，`✗ build-mcp-bridge-payload gave up on the lock: database is locked`。
  - `timeout: readonly ? BUSY_TIMEOUT_MS : 0`：exit 1，`✗ update-mcp-sync-state gave up on the lock`。
  - 兩條斷言各自抓得到回歸，變異都已用 `git checkout` 還原。
- 穩定度：未變異時在 Node 22.20.0 連跑 4 次、22.16.0 跑 1 次，全部通過。CI 1774a88 的 log 顯示這一段（05:03:42→05:03:45）也通過了。

**S-1：已修好**
- `scripts/lib/sqlite.cjs` 改成經由技能那份的 `openDatabase` 開連線，busy timeout 跟著生效（同樣實測 5000）。

**S-2：已修好**
- 新增 `MIN_NODE_VERSION`、`isSupportedNodeVersion`、`assertSupportedNodeVersion`（`connection.ts:34-50`）。`loadSqlite` 先檢查版本，才裝警告過濾、才呼叫 `getBuiltinModule`，所以檢查失敗時不會重複包裝 `emitWarning`；成功之前也不會寫入 `sqlite` 快取。
- 在 Node 20.19.2、20.12.2、18.18.2 重新 build 後，我實測：
  - `init`：exit 1，訊息為 `Memoria needs Node.js >= 22.16 … this is Node.js <版本>`。
  - `verify --json`：db_migrate、db_connect、db_integrity 三項的 detail 都帶這段訊息。
  - `preflight --json`：照常輸出，node_version 為 fail，fix 寫 `>= 22.16`。
  - `--help`、`doctor`：照常可用。
- 單元測試先紅後綠的說法合理（匯出不存在）；`loadSqlite` 是否真的呼叫檢查，見 N-8。

**S-3：證據補記已完成，追蹤 issue 未建立**
- plan:278 補上 run 47986805092 的兩輪結果與 SCN-006 失敗型態，內容正確。
- 「另開 issue-48」尚未落實，見 S-4。

**N-1：已修好**
- `fileMustExist` 及讀寫模式下的檢查已刪除，5 個呼叫點也拿掉這個旗標。
- 原測試改為斷言檔案不會被建立。

**N-2：已修好**
- `runTransaction`（`connection.ts:181-205`）遇到 `fn` 回傳 thenable 時會拋 TypeError 並 ROLLBACK；ROLLBACK 本身失敗時，拋出的是原本的錯誤。
- 變異實測：分別拿掉這兩段，各自讓 `runTransaction` 測試失敗（16 過 1 敗）。

**N-3：已修好**
- 新增的特性測試在剝除字面值那行被拿掉時會失敗（`statement binding` 16 過 1 敗）。

**N-4：已修好**
- smoke 在 `beforeExit` 多發一條訊息不含 SQLite 的 ExperimentalWarning，並斷言它出現在 stderr（`scripts/test-smoke.sh:251`）。
- 變異實測：把過濾條件改成吞掉所有 ExperimentalWarning 並重新 build，smoke exit 1，`✗ recall --json: a non-SQLite ExperimentalWarning no longer reaches stderr`。還原後已重新 build。

**N-5：已修好**
- `isDbOpen` 已刪除，src、scripts、skills、tests 都沒有殘留引用。
- core 以外的過濾與連線邏輯只剩技能那一份。

**N-6、N-7：揭露充分**
- 兩項都不修，已記在 README TBD-5，寫明理由（`node -p` 實際上不會回非數字；布林綁定不構成回歸，bind-hook 為 0 筆），也寫明了「維持現狀」。

### 增量範圍每個變動檔案的結論

**程式**
- `src/core/db/connection.ts`：正確（見 S-2、N-1、N-2、N-5）。只匯入型別（`import type … 'node:sqlite'`），沒有循環匯入。
- `src/core/db/verify.ts`、`src/core/db/memory-browser.ts`：只拿掉旗標，行為不變。理由：舊程式的檢查只在 `!readonly` 時執行，而這 5 個呼叫點都是 readonly。
  - 實測 17a399f（以 `git archive` 解到暫存目錄後 build）與 1774a88 在資料庫不存在時，`verify --json` 的 db 相關檢查逐字相同（`db_exists fail sessions.db missing`），也都不會建立檔案。
- `src/core/index.ts`：多匯出 `isSupportedNodeVersion`、`MIN_NODE_VERSION`。這兩個是純函式與常數，引入時不會載入 `node:sqlite`。preflight 原本就從同一個 barrel 匯入 `existsSync`，所以在 Node 18／20 上 preflight 照常執行（已實測）。
- `src/cli/preflight.ts`：改用共用的判斷，fix 文字由常數組出，輸出與先前相同（已實測）。
- `skills/memoria-memory-sync/scripts/sqlite.mjs`：正確（見 M-1）。
- `scripts/lib/sqlite.cjs`：改用 `require` 載入技能那份 ESM，正確（見下方「受影響之處」）。

**測試**
- `tests/connection.test.ts`：新增 5 項，`after` 改成只關閉仍開著的連線（因為有一項測試會自己 close），正確。
- `scripts/test-mcp-e2e.sh`：持鎖段正確。等鎖輪詢最多 5 秒，前提失敗會直接 exit。
- `scripts/test-smoke.sh`：正確（見 N-4）。

**文件**
- `docs/agents/architecture.md`：與實作一致。core 與技能腳本各自設 5000、需要一起改；`fn` 必須同步；載入前檢查 `MIN_NODE_VERSION`；測試 helper 包一層技能那份。
- `CHANGELOG.md`：與實作一致。「CLI stops at its first database access with an error naming the 22.16 floor」已實測；「waits up to 5 seconds」與程式一致。
- `docs/issues/issue-46/implementation-plan.md`：Task 4.3 的證據與我的重現相符，只有 issue-48 的說法與事實不符（S-4）。
- `docs/issues/issue-46/README.md`：TBD-5 與 Timeline 正確。`## 現況` 的 head 與「現行 review」仍寫 17a399f，屬於記帳區段，存下本報告時隨同更新即可。
- `docs/issues/issue-46/review-17a399f.md`（af9bf70）：記帳提交，見下方。

**af9bf70 記帳提交**
- `verify-artifact.py --reviewed 17a399f… --head af9bf70` 回 OK（exit 0）。
- 只動到兩個檔案：新增 review-17a399f.md，以及 README 的核准 commit、Timeline、現況、現行 review，沒有夾帶程式變更。
- `## 現況` 在第 21 行，位於 `## 概述`（第 8 行）之後、`## 快速導覽` 之前，位置正確。

### 受影響之處的重新查核

**`runTransaction` 的 27 個呼叫點**
- 我用 TypeScript checker 列出每個 callback 的回傳型別：14 個是 `void`，2 個是 `number`，其餘是一般物件或 record。沒有 Promise，也沒有帶 `then` 欄位的型別，新加的防線不會誤擋。
- ROLLBACK 失敗時吞掉第二個錯誤，可以接受：
  - 現代 SQLite 的 ROLLBACK 實際上只會在連線已關閉時失敗，此時 `withDb` 下一次會依 `db.isOpen` 重開連線。
  - 被拒的 async `fn` 之後若 reject，會變成未處理的 rejection，與 better-sqlite3 的同名防線相同，不構成回歸。

**`loadSqlite` 的版本檢查對 bundle、serve、SDK 的影響**
- bundle 在支援的 Node 上行為不變：Node 22.20.0 全量回歸、Node 22.16.0 的 unit 與 smoke 都通過。
- `serve` 與直接引用 core 的程式走同一條 `openDb`。
- `src/sdk.ts` 只匯入型別，不受影響。

**`scripts/lib/sqlite.cjs` 改成 `require(esm)`**
- 用到它的有 18 支 `test-*.sh` 與 4 支 `.mts` driver（daily-race、memory-browser、ui-http、ui-browser-fixture；後兩者經 tsx 走 ESM→CJS→ESM）。
- 在 22.20.0 全數通過；在 22.16.0 重跑 smoke、mcp-e2e、cli-memory（daily-race driver）、memory-browser、ui-http、repo-edge、migrations，全部 exit 0。
- 在 22.16.0 與 22.20.0 直接 `require` 都不印 require(esm) 警告。
- 所有 log 以 grep 檢查 `ExperimentalWarning: SQLite`、`Support for loading ES Module`，都是 0 筆。
- `sqlite.mjs` 沒有 top-level await。

**新的 busy timeout 對技能腳本與測試的影響**
- 只在遇到鎖時才等待，沒有鎖時行為不變。
- `test-repo-promotion`（技能腳本的既有回歸）、`test-repo-edge`（S-1 指出的併發段）、`test-vector-recall`（doctor 修法與 ingest）都通過。
- vector helper 不使用 `node:sqlite` 或 `sqlite.mjs`（已用 grep 確認），所以不受影響。

**文件與實作的一致性**
- 見上方「文件」各點。
- 只有 `docs/HANDOVER-improvements.md` 還提到 `fileMustExist`，那是歷史紀錄。

### 驗收與證據
- **SCN-003**：現在完全成立。上一份報告指出的併發退化（M-1）已修，並有先紅後綠的持鎖測試，變異兩條都抓得到。其餘證據沿用上一份報告。
- **SCN-004**：成立，斷言加強了（N-4 有變異證據）。22.16.0 上 smoke 的警告段實際執行了，log 有 `[smoke] SQLite ExperimentalWarning is filtered, other warnings are not`，接著是 `ok`。
- **SCN-001（S-2 補強）**：低於 22.16 的 Node 現在由 CLI 自己印出寫明門檻的錯誤，已在 18.18.2／20.12.2／20.19.2 實測。自動化覆蓋的缺口見 N-8。

其餘沿用 review-17a399f.md。

### 豁免、待確認與限制

**豁免**：無。

**待確認**：
- issue-48 尚未建立（S-4）。
- CI run 47991151153 第 1 輪結論為 failure，尚未重跑。

**我實際跑的命令**：全部都加上 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u NODE_OPTIONS` 前綴。

- Node 22.20.0：
  - `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`：exit 0。
  - `pnpm run test:unit`：33 項全過。
  - CI 五組共 32 支腳本（core／adapters／wiki／http-mcp／repo，依 CI 順序）：全部 exit 0。
  - `test-mcp-e2e` 另外重跑 3 次：0 0 0。
- Node 22.16.0：
  - `test:unit`：33 項全過。
  - `test-smoke`、`test-mcp-e2e`、`test-cli-memory`、`test-memory-browser`、`test-ui-http`、`test-repo-edge`、`test-migrations`：全部 exit 0。
- Node 20.19.2／20.12.2／18.18.2：`dist/cli.mjs` 的 `init`、`preflight --json`、`doctor`、`verify --json`、`--help`，結果見 S-2。
- 17a399f 與 1774a88 在資料庫不存在時的 `verify --json` 比對：相同。
- 變異測試共 7 個：
  - `sqlite.mjs` 2 個：都會紅。
  - `connection.ts` 的 thenable 檢查、ROLLBACK 防護、字面值剝除 3 個：都會紅。
  - 拿掉 `loadSqlite` 的版本檢查呼叫 1 個：不會紅（N-8）。
  - 吞掉所有 ExperimentalWarning 1 個：smoke 會紅。
  - 全部已還原並重新 build，`git status --short` 為空；暫存檔只在 /tmp/claude-1000/s/987094039773/scratchpad/rev46b。

**沒有做的**：
- 沒有跑 npm-install 組（`test-installer-platform`、`test-service-manager`、`test-npm-install`）與 `test-no-clone-install`。這兩組在 CI 1774a88 都通過，增量也沒有改動打包。
- 沒有重跑 probe。

**CI 狀態**：run 47991151153（head 1774a88，attempt 1）已結束，結論 failure。
- 9 個 job 成功：Static、Package + no-clone、E2E core／adapters／wiki／repo、npm install ubuntu／macos、Node 22.16 smoke。
- `E2E (http-mcp)` 失敗於 `test-vector-recall.sh` 的 `✗ 2 of 274 recalls failed during a large ingest`。
  - 這是 plan Task 3.6 已記錄的同一種向量 ingest 偶發失敗（2026-11-26 決定遇到時重跑），走的是 libSQL vector helper，不經過本增量改動的程式。
  - 同一個 job 裡的 `test-memory-browser`、`test-ui-http`、`test-http-api`、`test-mcp-e2e`（含新的持鎖段）都通過。
  - 尚未重跑。建議建立 PR 前執行 `gh run rerun 47991151153 --failed`，並在 README `## 現況` 記下結果。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
