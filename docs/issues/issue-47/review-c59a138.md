# 審查報告
- 範圍：完整交付範圍（TARGET `main`，origin/main 與 GitHub `refs/heads/main` 皆為 407c40b；分支 `issue-47-reference-docs` 僅在本機，未推送、無 PR）
- Reviewed BASE SHA：407c40b096d72e35e42eaed516cbe866d08d3c5a（`git merge-base origin/main c59a138`，與上一份報告的 Reviewed BASE 相同）
- Reviewed HEAD SHA：c59a13898bb7cd7c3a35bab232fcc7df3147ceb4
- Reviewed HEAD 提交：`docs(issue-47): 現況指向現行 review review-3f7ce31`
- Reviewed patch-id：597b32d21e5d9603db6d7ccc333dd855f4ee3f58（`git diff 407c40b c59a138 | git patch-id --stable`）
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，未參與本 issue 的實作
- 核准基線：407c40b096d72e35e42eaed516cbe866d08d3c5a（`**核准 commit**` 仍為 `待提交`；`git log -1 -G '^- \*\*核准來源\*\*' c59a138 -- docs/issues/issue-47/README.md` 推導為 407c40b，與上一份報告相同。`3f7ce31..c59a138` 對 README 的改動只在 `## 現況`（新增）、待確認事項 TBD-4、步驟 2 證據、Timeline，`## 驗收條件` 未變）
- 增量覆審：上一份報告 [review-3f7ce31.md](./review-3f7ce31.md)（綁定 3f7ce31、完整交付範圍、RETURN TO execute-task），增量範圍 `3f7ce31..c59a138`。條件核對：3f7ce31 是 c59a138 的祖先（`git merge-base --is-ancestor`），之後沒有改寫歷史；merge-base 仍是 407c40b；本輪由協調者交付上一份報告與增量範圍。三項都成立。

## 問題與風險

### MUST FIX

無。

### SHOULD FIX

無。

### NICE TO HAVE

1. **第 4 步的「the MCP ingest」在自訂命令路徑上用詞略寬**：`skills/memoria-memory-sync/references/REFERENCE.md:139-140`
   - 程式：`run-sync-with-enhancement.sh:60-82` 有兩條路徑。設了 `MEMORIA_MCP_ENHANCE_CMD` 時跑的是使用者的自訂命令（第 61 行訊息為「running MCP/libSQL enhancement command」），不跑內建的 `ingest-mcp-libsql.mjs`。不論哪條路徑，向量步驟（第 88-95 行）都排在它之後；strict 模式下自訂命令失敗一樣在第 65-67 行 `exit 1`。所以「after」與「exits before it」在兩條路徑都成立。
   - 問題只在名稱：同一段的第 3 步把這一步叫「enhancement command」，第 4 步改叫「MCP ingest」。讀者可能以為設了自訂命令時，內建 ingest 還是會跑。
   - 增量引入的新句子。不構成與程式不符，不影響判定。
   - 建議：日後碰到這段時，可以改成「after step 3 (the custom enhancement command or the built-in MCP ingest)」，失敗那句也改用「a failed step 3」。

## 已查核維度

### 上一份報告的發現逐項確認

| # | 等級 | 結論 | 依據 |
| --- | --- | --- | --- |
| 1 | MUST FIX | 已修 | `REFERENCE.md:138-141` 寫明要同時設 `LIBSQL_URL` 才會跑，而且排在 MCP ingest 之後；預設 `MEMORIA_MCP_STRICT=1` 時，MCP ingest 失敗會先結束；向量步驟本身失敗只記錄、繼續。對照 `run-sync-with-enhancement.sh`：第 50 行的 `if [ -n "${LIBSQL_URL:-}" ]` 包住第 88-95 行；兩個 strict 出口在第 65-67 行（自訂命令）與第 76-78 行（內建 ingest）；第 27 行預設 `MCP_STRICT=1`；`MEMORIA_MCP_STRICT=0` 時兩條路徑都會繼續往下走到向量步驟，與文件的寫法一致；第 92-93 行失敗後繼續。`vector-ingest.mjs:34-36` 本身也要求 `LIBSQL_URL`。用詞的小問題見本報告 NICE 1 |
| 2 | SHOULD FIX | 已修 | `REFERENCE.md:68-71` 改寫成「`sessions` or `events` upsert」。`src/core/db/schema.ts:76-77` 與 `100-101` 兩張表都有 `AFTER DELETE` trigger（`trg_recall_fts_sessions_ad`、`trg_recall_fts_events_ad`）。`src/core/db/session.ts:22-31` 與 `43-51` 兩處都是 `ON CONFLICT(id) DO UPDATE`。「REPLACE 不觸發 AFTER DELETE」與 `session.ts:16-21` 的註解相符，`src/` 沒有任何地方開啟 `recursive_triggers`（grep 只命中該註解）。「re-imported memory」能同時涵蓋 session 與 event，正確 |
| 3 | SHOULD FIX | 已修 | `REFERENCE.md:67` 列出三種寫法。本輪 `grep -rl` 的結果：`INSERT OR REPLACE` 9 個檔，`ON CONFLICT` 7 個檔（13 處全部是 `DO UPDATE`，沒有 `DO NOTHING`），`INSERT OR IGNORE` 4 個檔（`git-promote`、`git-scan`、`memory-note`、`schema`）。與步驟 2 證據的 9／7／4 一致 |
| 4 | NICE | 已修 | `REFERENCE.md:41` 寫「ships with the package and whose dependencies and model `memoria setup --vector` installs」。`package.json` 的 `files` 含 `skills/memoria-vector/*.mjs`；`npm pack --dry-run` 確認套件裡有 `deps.mjs` 與 `vector-ingest.mjs`。`deps.mjs:3` 寫 helper 隨全域套件發佈，第 11 行寫快取目錄由 `setup --vector` 寫入。`src/cli/commands/setup.ts:55` 與 `425` 是「install deps + warm model」。全部相符 |
| 5 | NICE | 已修 | `REFERENCE.md:63-65` 補上 `https://github.com/raybird/Memoria/blob/main/src/core/db/schema.ts`，`curl` 回 200。`origin/main:src/core/db/schema.ts:573` 有 `export function initDatabase`。「source files are not in the installed package」與 `npm pack --dry-run` 一致（`src/` 0 個檔） |
| 6 | NICE | 已修 | 步驟 2 證據改成第 41、63、64、138 行，與本輪 AC-3 grep 的實際命中相同 |

### 驗收與證據（本輪重跑）

- **AC-1：符合。** 否定 grep 無結果（rc=1），肯定 grep 命中第 52 行。增量沒有動到這一節。
- **AC-3：符合。** `grep -n "keyword|tree|hybrid|vector\|MEMORIA_VECTOR_ENABLE\|schema.ts"` 命中第 41、63、64、138 行。增量裡新增或改寫的每一句都已在上表逐句對照，與程式相符。
- `pnpm run release:docs-check`：`Release doc sync check passed for v1.41.2`。
- `npm pack --dry-run --json`：`skills/memoria-memory-sync/references/REFERENCE.md` 仍在套件內，套件檔案清單沒有變化。
- README 證據：
  - 步驟 2 的行號與 9／7／4 計數都與實查一致。`session.ts` 第 43 行確實是 `upsertEvent`。
  - 證據把第 50 行引成 `if [ -n "$LIBSQL_URL" ]`，原文是 `"${LIBSQL_URL:-}"`。這是省略寫法，語意相同。
  - TBD-4 準確記錄六項發現與處理方式，結論是「不改驗收」，與 `## 驗收條件` 未變相符。
  - Timeline 新增的一列寫「MUST FIX 1、SHOULD FIX 2」，指的是件數，與上一份報告相符。
  - `## 現況` 的 `**現行 review**` 指向 review-3f7ce31.md，在 c59a138 當時正確；保存本報告時應改指向本報告。

### 增量內每個變動檔案的結論

- `skills/memoria-memory-sync/references/REFERENCE.md`：符合，只有 NICE 1 一項用詞建議。
- `docs/issues/issue-47/README.md`：屬記帳與證據，內容與實查一致（見上）。
- `docs/issues/issue-47/review-3f7ce31.md`：屬保存上一份報告，內容與 6a7a370 的版本逐字相同，無需審查內容。

### 受影響範圍

增量只改 Markdown，沒有程式、測試或設定變更。上一份報告的「相關失敗面」中有兩項當時未覆蓋，本輪已確認處理好：只設 `MEMORIA_VECTOR_ENABLE` 卻什麼都沒發生，以及 agent 依文件把 `events` 的 upsert 改回 `REPLACE`。其他結論的前提沒有改變。

其餘沿用 review-3f7ce31.md。

### 豁免、待確認與限制

- 沒有 Gate 豁免，README 的 TBD-1～TBD-4 都已解決。
- 本輪新增的限制：無。`bash scripts/test-npm-install.sh` 沒有重跑，理由與上一份報告相同，而且本輪已用 `npm pack --dry-run` 確認檔案清單。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
