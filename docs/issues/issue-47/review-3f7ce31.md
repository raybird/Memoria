# 審查報告
- 範圍：完整交付範圍（TARGET `main`，origin/main 與 GitHub `refs/heads/main` 皆為 407c40b；分支 `issue-47-reference-docs` 僅在本機，未推送、無 PR）
- Reviewed BASE SHA：407c40b096d72e35e42eaed516cbe866d08d3c5a（`git merge-base origin/main 3f7ce31`）
- Reviewed HEAD SHA：3f7ce31（`docs(issue-47): 更新 REFERENCE.md 過時的測試、CI、資料模型與語意召回說明`）
- Reviewed patch-id：9aef71158eb3a2cbdeb85074089d3a411489b6b7（`git diff 407c40b 3f7ce31 | git patch-id --stable`）
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，未參與本 issue 的實作
- 核准基線：407c40b096d72e35e42eaed516cbe866d08d3c5a（`**核准 commit**` 為 `待提交`；依 acceptance.md 的 `git log -1 -G '^…\*\*核准來源\*\*…' 3f7ce31 -- docs/issues/issue-47/README.md` 推導，與預期相符。`git diff 407c40b 3f7ce31 -- README.md` 只動到步驟狀態與證據、Timeline、`**狀態**`，`## 驗收條件` 未變）

## 問題與風險

### MUST FIX

1. **`MEMORIA_VECTOR_ENABLE` 步驟漏寫它只在 `LIBSQL_URL` 分支內執行**：`skills/memoria-memory-sync/references/REFERENCE.md:137-138`
   - 現況：第 136 行寫「Optional enhancement command if `LIBSQL_URL` is set」，第 137 行另起一步寫「Optional semantic ingest if `MEMORIA_VECTOR_ENABLE=1`」，讀起來像兩個獨立條件，只要設 `MEMORIA_VECTOR_ENABLE=1` 就會 embed。
   - 程式：`skills/memoria-memory-sync/scripts/run-sync-with-enhancement.sh:88-95` 的向量 ingest 包在第 50 行 `if [ -n "${LIBSQL_URL:-}" ]` 裡面。沒設 `LIBSQL_URL` 時腳本只印第 97 行的 `[enhance] skipped`，完全不提向量。另外 `MEMORIA_MCP_STRICT=1`（預設值）下 MCP ingest 失敗時，腳本在第 65-67 行或第 76-78 行就 `exit 1`，根本走不到向量步驟。
   - 影響：照文件只設 `MEMORIA_VECTOR_ENABLE=1` 的 agent 會得到一個沒寫入的語意索引，而且沒有任何錯誤訊息（`recall --mode vector` 之後只會悄悄退回字面）。AC-3 要求「每一句都與程式現況相符」，這句不符合。步驟 2 證據引用了第 88-95 行，但沒看外層第 50 行的條件。
   - 建議：改成類似「4. If `LIBSQL_URL` is set and `MEMORIA_VECTOR_ENABLE=1`: after the MCP ingest, embeds the same payload with `skills/memoria-vector/vector-ingest.mjs`; a vector failure is logged and the run continues (a failed MCP ingest under `MEMORIA_MCP_STRICT=1` exits before this step)」，或把它寫成第 3 步的子項目。

### SHOULD FIX

2. **issue-6 的防護只點名 `sessions`，但 `events` 也被改成 upsert，風險一樣**：`REFERENCE.md:67-70`
   - 9ef5f1f（issue-6）把 `sessions` 和 `events` 兩個語句都改成 `ON CONFLICT(id) DO UPDATE`（`src/core/db/session.ts:22-31`、`43-51`）。`events` 也有 `AFTER DELETE` trigger（`src/core/db/schema.ts:100-103`），改回 `REPLACE` 一樣會留下舊的 `recall_fts` 列，同一筆 decision 或 skill 會被召回兩次。
   - 文件那句話本身沒錯，而且 AC-3 原文也只寫了 `sessions`。可是這一段是要提醒 agent 不要改回去，只寫一張表，另一張就沒防到。上一句「keep whichever a statement already uses unless requested」只涵蓋沒人要求修改的情況。
   - 建議：改成「Never turn the `sessions` or `events` upsert in `importSession` back into `REPLACE`」，結果那句寫「a re-imported session or event」。

3. **「Writes use both」漏了第三種寫法 `INSERT OR IGNORE`**：`REFERENCE.md:66`
   - 程式還用 `INSERT OR IGNORE` 讓操作冪等：`src/core/db/git-promote.ts:87,96,108,122,248`（包括寫入 `sessions` 與 `events`）、`src/core/db/memory-note.ts:55`、`src/core/db/git-scan.ts:91`。「both」暗示只有兩種。步驟 2 證據的盤點（9 個檔、7 個檔）也只算了兩種寫法。
   - 實際影響不大：後半句「keep whichever a statement already uses」對 `OR IGNORE` 一樣適用。但 AC-3 要求每句都與程式相符，所以列為 SHOULD FIX。
   - 建議：改成「Writes use `INSERT OR REPLACE`, `INSERT ... ON CONFLICT ... DO UPDATE` and, for idempotent promotion and scans, `INSERT OR IGNORE`; keep whichever a statement already uses unless requested.」

### NICE TO HAVE

4. **「installed by `memoria setup --vector`」用詞不精確**：`REFERENCE.md:41`
   - helper 腳本 `skills/memoria-vector/*.mjs` 本來就隨套件發佈（`package.json` 的 `files`）。`setup --vector` 做的是安裝 helper 的依賴、預熱模型，條件符合時再 ingest（`src/cli/commands/setup.ts:55`、`425-477`）。
   - 另外，設定存檔後 `applyEffectiveVectorEnv` 會自動推導 `LIBSQL_URL`（`src/core/install-settings.ts:201-229`），使用者不一定要自己 export。說「needs `LIBSQL_URL`」仍然正確，因為最後擋關的就是它。
   - 建議：改成「whose dependencies `memoria setup --vector` installs」。

5. **`## Data Model Notes` 指向的路徑不在 npm 套件內**：`REFERENCE.md:63,70`
   - `src/core/db/schema.ts` 與 `src/core/db/session.ts` 在套件裡不存在（`npm pack --dry-run` 顯示 `src/` 0 個檔）。TBD-1 處理 `AGENTS.md` 時，正是為了這個原因改用 GitHub 網址。
   - 這是 AC-3 明文指定的寫法，而且全檔本來就是 repo 模式（第 7 行 `src/cli.ts`、`./cli`），所以不算缺失。要讓安裝副本也點得到，可以改用 `https://github.com/raybird/Memoria/blob/main/src/core/db/schema.ts`。

6. **步驟 2 證據的行號差 1 行**：`docs/issues/issue-47/README.md` 步驟 2 寫「AC-3 的 grep 命中第 41、63、136 行」，實際命中的是第 41、63、137 行（第 136 行是 `LIBSQL_URL` 那一步）。修上面第 1 項時，行號本來就會變，請一併更新。

## 已查核維度

### 驗收與證據

**AC-1：符合。**
- 否定 grep `grep -nE "two explicit test scripts|No Jest|bash scripts/test-" REFERENCE.md` 沒有結果（rc=1）。
- 肯定 grep 命中第 52 行。
- `npm pack --dry-run --json`：套件含 `skills/memoria-memory-sync/references/REFERENCE.md`，不含 `AGENTS.md`、`scripts/test-*`、`src/`。
- 網址：`git ls-remote origin refs/heads/main` 是 407c40b，`origin/main:AGENTS.md` 第 129 行有 `## CI Parity Checklist`，`curl` 該網址回 200。
- 「mirrors `.github/workflows/ci.yml`; when the two disagree, follow CI」與 `AGENTS.md`「Source of Truth for Commands」一致。

**AC-2：符合。** `REFERENCE.md:55-59` 的兩類分工對照 `origin/main:AGENTS.md:121-122`：`tests/**/*.test.ts`、`node:test`、`pnpm run test:unit` 放純函式與模組測試；cross-process、CLI-bundle、install、non-invasive 契約留在 `scripts/test-*.sh`。兩邊一致。

**AC-3：未完全符合。** grep 命中第 41、63、137 行。逐句對照結果如下：
- 第 41 行的 recall 模式與 `route_mode`：`vector_timeout` 與 `vector_unavailable` 取自 `src/core/memoria.ts:754`；`error` 狀態也歸到 `vector_unavailable`。`LIBSQL_URL` 與 helper 的閘門在 `src/core/recall-vector.ts:385-387`。這兩處正確，`setup --vector` 的用詞見第 4 項。
- 第 63 行的 schema 位置：`initDatabase` 在 `src/core/db/schema.ts:573`，正確。
- 第 66 行的寫入方式見第 3 項。
- 第 67-70 行的 trigger 機制與 `session.ts:16-21` 的註解、9ef5f1f 的提交說明相符（REPLACE 的隱式 DELETE 不觸發 `AFTER DELETE`，`AFTER INSERT` 照跑）。只寫 `sessions` 的問題見第 2 項。
- 第 98-105 行的 fail-open：`recallVector` 遇到缺 URL、缺 helper、逾時或例外，一律回非 ok 狀態，`memoria.ts:753-754` 退回 `keywordRaw`，正確。「本機 SQLite 是真相來源」與 Complementary Strategy 第 128 行一致。`skills/memoria-vector/README.md` 在套件內。
- 第 137-138 行的 `MEMORIA_VECTOR_ENABLE` 見第 1 項（MUST FIX）。

**偏離 AC-3 原文：理由成立，揭露也足夠，不需要使用者決策。** AC-3 原文要求寫「其餘沿用 `INSERT OR REPLACE`」，同一條 AC 又要求「每一句都與程式現況相符」，兩者互相矛盾：`ON CONFLICT ... DO UPDATE` 出現在 7 個檔（`git-repo`、`memory-attributes`、`schema`、`session`、`source`、`telemetry`、`wiki`）。實作者選擇照程式現況寫，在步驟 2 證據明寫偏離與理由，而且「保留各語句原本的寫法」符合原文「其餘不動」的本意。依 acceptance.md，這屬於「差異未改變條件、動作、結果或必要檢查」，原核准仍有效，不需要修訂規格。只是盤點時漏了 `INSERT OR IGNORE`（見第 3 項）。

**步驟 3：**
- 本輪重跑 `pnpm run release:docs-check`：`Release doc sync check passed for v1.41.2`。
- `bash scripts/test-npm-install.sh` 沒有重跑，理由見「限制」。

### 相關失敗面

- 舊錨點懸空：`git grep -i "ci-parity-checklist|single-test-focus|Single-Test Focus" 3f7ce31`（排除 issue-47 目錄）沒有結果。`deployed/DEPLOYED_REFERENCE.md`、`DEPLOYED_SKILL.md`、`SKILL.md:234`、`docs/` 都沒有連到被移除的章節。`docs/agents/project.md:10` 指的是根目錄 `AGENTS.md` 的同名章節，不受影響。判定：無問題。
- 安裝副本離線閱讀時看不到 CI 清單：這是 TBD-1 已接受的代價。判定：已揭露。
- 依文件設定環境變數卻什麼都沒發生（只設 `MEMORIA_VECTOR_ENABLE`）：文件沒有覆蓋這個情況，判定為 MUST FIX（第 1 項）。
- agent 依文件改寫 upsert：`sessions` 有防護，`events` 沒有（第 2 項）。

### Diff 以外的其餘內容

逐段對照程式：
- 第 15-37 行的 CLI 命令：`sync --dry-run`、`verify --json`、`index build`、`govern review --json`、`stats`、`doctor` 都存在於 `src/cli/commands/`。
- 第 42 行的 `route_mode=skipped`：見 `memoria.ts:674,689`。
- 第 72-75 行的匯入防護：見 `src/core/utils.ts:506-540`。
- 第 79-81 行的輸出路徑：見 `src/core/db/sync.ts:19,78,132`。
- 第 143-145 行的腳本與第 178-180 行的範本檔都存在。

以上都符合，沒有發現新的過時處。

**`## Complementary Strategy`（不在範圍內，只查明顯錯誤）：** 對照 `build-mcp-bridge-payload.mjs:12-13,162`、`build-mcp-tool-requests.mjs:75`、`ingest-mcp-libsql.mjs:9-10`、`update-mcp-sync-state.mjs:10` 與 wrapper 第 27、50-82 行，以下說法都正確：`MEMORIA_MCP_PAYLOAD`、`.memory/exports/mcp-bridge/`、`_meta`、`MEMORIA_MCP_SERVER_*`、`MEMORIA_MCP_SYNC_TARGET`、`MEMORIA_MCP_PAYLOAD_MODE`（預設 `incremental`）、`MEMORIA_MCP_STRICT`（預設 1）、自動模式。沒有明顯錯誤。wrapper 第 21 行的 usage 沒列 `MEMORIA_VECTOR_ENABLE`，但那是腳本，不在本 issue 範圍。

### 需求、架構、安全、品質

- 需求：範圍只有一個交付檔，加上 issue 記帳。`deployed/`、程式、測試腳本都沒有動，符合「不做」清單。
- 架構：不適用，沒有程式變更。
- 安全：不適用。新增的 GitHub 網址是公開 repo 的 `blob/main`，沒有帶任何憑證或內部資訊。
- 品質：新章節簡潔，沒有重複維護清單，與 TBD-1 的「單一真相來源」一致。沒有過度設計。

### 豁免、待確認與限制

- README 的 TBD-1 到 TBD-3 都已解決，沒有 Gate 豁免。README 還沒有 `## 現況`（流程契約 2.8），由協調者在保存報告的提交中建立。
- 限制：
  - `bash scripts/test-npm-install.sh` 沒有重跑。這次只改套件內一份 Markdown 的內容，檔案清單我已用 `npm pack --dry-run` 確認，安裝流程本身不受影響。
  - 實作者回報的 exit 0 沒有附命令輸出的保存位置。

## 流程判定
RETURN TO execute-task

需要修正第 1 項（MUST FIX）。建議同一輪一起處理第 2、3 項，並更新步驟 2 證據（含第 6 項的行號）。修正後可以依 review-evidence.md「增量覆審」，以本報告和 `3f7ce31..新 HEAD` 送審。
