# 審查報告
- 範圍：完整交付範圍（issue-45，分支 `issue-45-node-test`，`ce70c48..5612bc4`，共 3 個提交）
- Reviewed BASE SHA：`ce70c485913987c0fe5d0d8c8b78bfe0c7c7ac56`（= main = merge-base，用 `git merge-base main 5612bc4` 核對過）
- Reviewed HEAD SHA：`5612bc4f9514f787744711365ad4393be8de3840`
- Reviewed patch-id：`dc79dc90947e131c86912d1526678c80a297ebf3`（用 `git diff ce70c48 5612bc4 | git patch-id --stable` 重算，和提供的值相同）
- 獨立 reviewer：Claude（獨立 reviewer subagent，未參與實作）
- 增量覆審：上一份報告 review-164b275.md，增量範圍 `164b275..5612bc4`；處理上一份 PASS 的建議（使用者選擇與 TBD-4～7 對應）

## 問題與風險

### MUST FIX
無。

### SHOULD FIX
無。

### NICE TO HAVE

**N-1　Layout 新增的 `tests/` 那行插在 `src/` 各項中間**（這次增量引入）
- 位置：`AGENTS.md` 第 162 行，在 `## Repository Layout` 底下，夾在 `src/core/`（第 161 行）和 `src/server.ts`（第 163 行）之間。
- 影響：內容本身正確，只是把原本連續的 `src/*` 項目切成兩段，查找時不太順。
- 建議（可選）：移到 `dist/cli.mjs` 之後，或接在 `scripts/test-*` 那幾項附近。不改也不影響任何判定。

## 已查核維度

### 增量覆審條件（review-evidence.md「增量覆審」）
- **條件 1**：成立。164b275 有綁定它、記完整範圍的持久化報告 review-164b275.md，判定 PASS。164b275 是 5612bc4 的祖先（`git merge-base --is-ancestor` 成立），中間沒有 merge 提交，也沒有改寫歷史。
- **條件 2**：成立。merge-base 仍是 ce70c48，和上一份的 Reviewed BASE 相同。
- **條件 3**：成立。由協調者交給我這個獨立 reviewer。
- **流程契約**：164b275 上 `docs/AGENTS.md` 是 2.8，增量沒有改 `docs/AGENTS.md` 或 `docs/agents/`。
- **增量的組成**：
  - 99d1602 是記帳提交。verify-artifact（`--reviewed 164b275 --head 99d1602`）回報 OK，內容只有新增報告、Timeline、`## 現況`、`**現行 review**`。
  - 5612bc4 只處理建議。verify-artifact 對 5612bc4 判 INVALID（AGENTS.md 被修改），這是預期內的結果，所以要做本次增量覆審。
  - 兩者合起來符合 2.8「只處理建議」的情形，新建議只限增量引入的問題。

### 逐項建議的處理（每個變動檔都有結論）
- **S-1（TBD-4，修正）**：已修好。
  - `docs/HANDOVER.md` §8 第 265 行改成新的純函式／模組測試寫成 `tests/**/*.test.ts`，走 `pnpm run test:unit`；跨程序、打包、安裝與非侵入契約仍是 `scripts/test-*.sh`。
  - 第 267 行 DoD 在 build/`--help` 之後、`test-*.sh` 之前補了 `pnpm run test:unit`。
  - 和 `AGENTS.md` 的 Definition of Done（第 5 步 test:unit）、`docs/agents/project.md:11-12` 的說法與順序一致。
  - 標點沿用該節既有的半形寫法。這段沒有夾帶其他改動。
- **S-2（TBD-5，做法 A）**：已修好。
  - `CHANGELOG.md` 的 `## [Unreleased]` 新增 `### Changed` 一行。寫法比照 1.23.0（第 409 行，確認位在 `## [1.23.0] - 2026-08-09` 底下）：一般 bullet、英文、識別字用 code span。
  - 內容和事實相符：test:unit 會跑 `tests/**/*.test.ts`、check 有型別檢查、CI static job 有跑、沒有新增依賴、腳本不變、出貨的 CLI 不變（增量沒動 `src/`、建置設定與 `files`）。
  - `implementation-plan.md` 步驟 3 原本錯的前例已改成「已記於 `[Unreleased]`…比照 1.23.0」。
  - `pnpm run release:docs-check` 在 HEAD 副本 exit 0（`Release doc sync check passed for v1.41.2`）。`release.sh` 發版時會提示把 Unreleased 移到新版本底下，這一行不會擋發版。
- **N-1（TBD-6，只在文件註明）**：已修好，我自己實測過。
  - `AGENTS.md:121` 補了「Name files `*.test.ts`: any other name is skipped without a warning, and a run that finds no test file still exits 0」，沒有加 CI 檢查，和使用者的選擇一致。
  - 實測（Node 22.20.0，scratch 獨立目錄，node_modules 用 symlink，命令加 `env -u` 前綴，執行 `node --import tsx --test "tests/**/*.test.ts"`）：
    - 只放 `x.spec.ts`（會丟錯）與 `helper.ts`（會丟錯）時，exit 0、`# tests 0`，完整輸出只有 TAP 統計，沒有任何警告。
    - `tests/` 是空目錄，或整個不存在時，都 exit 0、`# tests 0`。
  - 這句敘述屬實。下一行已經限定 Node 21 以上，和上一份報告在 Node 18/20 看到的「Could not find → exit 1」不衝突。
- **N-2（TBD-6，Layout 補 `tests/`）**：已補。內容和 `tsconfig.json` 的 include（`"tests/**/*.ts"`）以及 `package.json` 的 test:unit 一致。位置的小問題見上面 N-1。
- **N-4（TBD-6，補萬用字元實測證據）**：已補，我自己重做過。
  - 計畫步驟 2 新增的證據寫著：`tests/top.test.ts`、`tests/a/b/deep.test.ts`、會丟錯的 `tests/a/helper.ts` 和 `tests/a/x.spec.ts`，加引號執行，只跑到 top 和 deep。
  - 我重建同樣的結構，結果 exit 0，`ok 1 - deep runs`、`ok 2 - top runs`、`# tests 2`，helper 和 spec 都沒被載入（沒有出現 loaded 錯誤）。空目錄的結果也和證據一致。
- **N-3（TBD-7，另開 issue）**：照使用者選擇處理，`skills/memoria-memory-sync/references/REFERENCE.md` 在增量中沒有被改動。
- **夾帶改動**：沒有。
  - 5612bc4 只動 5 個檔：AGENTS.md（2 處）、CHANGELOG.md、HANDOVER.md、README（TBD-4～7 與一列 Timeline）、implementation-plan.md（步驟 2 與步驟 3 的證據）。
  - 每處都對得上上列建議或它的記帳。計畫的勾選狀態沒有變。

### README
- **TBD-4～6 的狀態欄**：
  - 狀態值都是允許的 `已解決`。
  - 狀態欄寫了日期 2026-12-04、使用者的選擇（「修正」「A 補 CHANGELOG」「三項都選修正」），以及結論（具體改了哪裡，TBD-6 另外寫明 N-1 不加 CI 檢查）。
  - 影響欄寫的是關聯 SCN。
- **TBD-7**：狀態維持 `待確認`，寫明「issue 尚未開；要開的 issue 是更新 REFERENCE.md 的測試說明，本 issue 不動這個檔案」。這符合 docs/AGENTS.md「待確認事項」的規定：決定另開追蹤 issue、還沒開好時維持 `待確認`，並寫明要開的 issue。影響欄寫「無」，可以接受。
  - 提醒（不是發現）：依 docs/AGENTS.md 狀態表，`已完成` 要求沒有待決定的項目。結案前要先開好 issue，再把 TBD-7 改成 `不影響本次交付` 並寫上編號，該 issue 也要回連這一項。
- **不含 `<`**：`## 待確認事項` 到檔尾分隔線、以及 `## 現況`，grep `<` 都沒有結果。新增的行行首沒有粗體或 `[`。
- **`## 現況`**：位在 `## 概述`（第 6 行）之後、`## 快速導覽`（第 26 行）之前，第 22 行。內容只有一行 `**現行 review**: review-164b275.md`，格式符合 document-types.md。保存本報告的提交要把它改成這份新報告的檔名。
- **Gherkin 沒變**：`## Gherkin 驗收劇本` 到 `## Gherkin 核准紀錄` 這段，在 ce70c48 和 5612bc4 之間 diff 為空。`**核准 commit**` 仍是 ce70c48，`**狀態**: 審查中` 沒有變。

### 公開 repo
- 增量 diff（含保存的報告）用 grep 找個人絕對路徑、本機 scratch 路徑、外部專案真名和 apiplus，都沒有找到。唯一命中的是報告裡描述查核方式的字面 `/home/`，不是實際路徑。
- 兩個提交訊息都沒有 AI 署名。

### 本輪實跑
在 5612bc4 的 `git archive` 副本裡執行（副本放在 session 暫存目錄，跑完不保留；node_modules 用 symlink，所有命令都加 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME`），以下全部 exit 0：
- `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`
- `pnpm run test:unit`（`# tests 12 / # suites 4 / # pass 12 / # fail 0`）
- `pnpm run release:docs-check`、`bash -n install.sh`
- `bash scripts/test-smoke.sh`（`[smoke] ok`）

### 受影響範圍
增量只改文件，沒有動 `src/`、建置腳本、CI、tsconfig、package.json 或測試檔。所以上一份報告關於 SCN-001～003、打包隔離、Node 版本與 CI job 的結論，前提都沒有改變，直接沿用。受影響的文件檢查（docs-check）和 DoD 指令已在上面重跑。

- **本輪限制**：沒有新增。
- **未動到的東西**：repo 工作目錄維持乾淨（`git status --porcelain` 為 0 行），沒有碰 `~/.memoria`，沒有停任何程序。

其餘沿用 review-164b275.md

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
