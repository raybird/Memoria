# 審查報告
- 範圍：完整交付範圍（TARGET `main`，origin/main 與 GitHub `refs/heads/main` 皆為 407c40b；分支 `issue-47-reference-docs` 僅在本機，未推送、無 PR）
- Reviewed BASE SHA：407c40b096d72e35e42eaed516cbe866d08d3c5a
- Reviewed BASE 來源：`git merge-base origin/main 0aa8119`，與上一份報告的 Reviewed BASE 相同
- Reviewed HEAD SHA：0aa8119d84499ec84eb72ec12519ccffec3be828
- Reviewed HEAD 提交：`docs(issue-47): 依 review-c59a138 統一增強流程第 3、4 步的名稱`
- Reviewed patch-id：a6d502c730a85493a178c3a7414071b26884ddbd（`git diff 407c40b 0aa8119 | git patch-id --stable`）
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，未參與本 issue 的實作
- 核准基線：407c40b096d72e35e42eaed516cbe866d08d3c5a（`**核准 commit**` 仍為 `待提交`；`git log -1 -G '^- \*\*核准來源\*\*' 0aa8119 -- docs/issues/issue-47/README.md` 推導為 407c40b，與上一份報告相同。`c59a138..0aa8119` 對 README 的改動只在 `## 現況`、待確認事項 TBD-5、步驟 2 證據、Timeline，`## 驗收條件` 未變）
- 增量覆審：上一份報告 [review-c59a138.md](./review-c59a138.md)（綁定 c59a138、完整交付範圍、PASS），增量範圍 `c59a138..0aa8119`。條件核對：c59a138 是 0aa8119 的祖先（`git merge-base --is-ancestor`），之後沒有改寫歷史；merge-base 仍是 407c40b；本輪由協調者交付上一份報告與增量範圍。三項都成立。上一份報告判 PASS，增量只處理使用者選了修正的建議 N-7（TBD-5）。b64881e 只保存上一份報告並更新 `**現行 review**` 與 Timeline，屬記帳提交，所以依流程契約 2.8 的建議修正覆審處理。

## 問題與風險

### MUST FIX

無。

### SHOULD FIX

無。

### NICE TO HAVE

無。

## 已查核維度

### 上一份報告的建議逐項確認

| # | 等級 | 結論 | 依據 |
| --- | --- | --- | --- |
| 1（N-7） | NICE | 已修 | `REFERENCE.md:139-141` 改成「after step 3 (the custom enhancement command or the built-in MCP ingest)」，失敗那句改成「a failed step 3」，與第 137 行第 3 步的「enhancement command」說法一致，照上一份報告的建議原文。對照 `run-sync-with-enhancement.sh`，兩條路徑都成立。一、設了 `MEMORIA_MCP_ENHANCE_CMD`：第 60-70 行 `eval` 自訂命令，不跑內建 ingest；strict 出口在第 65-67 行。二、沒設：第 71-81 行跑內建 `ingest-mcp-libsql.mjs`；strict 出口在第 76-78 行。第 27 行預設 `MCP_STRICT=1`。向量步驟在第 88-95 行，排在兩條路徑之後，並且和它們同在第 50 行 `if [ -n "${LIBSQL_URL:-}" ]` 之內，所以「runs only when `LIBSQL_URL` is set too」「after step 3」「a failed step 3 exits before it」都與程式相符。`MEMORIA_MCP_STRICT=0` 時兩條路徑都走到第 69 或 80 行後繼續，向量步驟仍會跑，文件只對預設值下斷言，沒有寫錯。第 92-93 行失敗後繼續，與「logged and the run continues」相符 |

### 驗收與證據（本輪重跑）

- **AC-1：符合。**
  - 否定 grep `grep -nE "two explicit test scripts|No Jest|bash scripts/test-"` 無結果（rc=1）。
  - 肯定 grep 命中第 52 行。
  - 增量沒有動到這一節。
- **AC-3：符合。**
  - `grep -n "keyword|tree|hybrid|vector\|MEMORIA_VECTOR_ENABLE\|schema.ts"` 命中第 41、63、64、138 行。
  - 與 c59a138 的命中行逐字相同，命中行內容沒有變。
- `pnpm run release:docs-check`：`Release doc sync check passed for v1.41.2`。
- README 記帳與證據：
  - TBD-5 引用的 N-7 內容與改法，都與 review-c59a138.md 和實際 diff 一致。結論是「不改驗收」，與 `## 驗收條件` 未變相符。
  - Timeline 新增兩列，與事件順序相符：「增量覆審 review-c59a138.md：PASS（建議 N-7 待決定）」、「N-7 照建議修正（TBD-5），待增量覆審」。
  - 步驟 2 證據補註「N-7 修正只改第 139～142 行，命中行不變」。diff 確認只刪舊的第 139-141 行、加新的第 139-142 行，第 138 行未動，第 5 步順延到第 143 行。補註正確。
  - `## 現況` 的 `**現行 review**` 指向 review-c59a138.md，在 0aa8119 當時正確；保存本報告時應改指向本報告。

### 增量內每個變動檔案的結論

- `skills/memoria-memory-sync/references/REFERENCE.md`：符合。只改第 4 步的兩處用詞，沒有引入新問題。
- `docs/issues/issue-47/README.md`：屬記帳與證據，內容與實查一致（見上）。
- `docs/issues/issue-47/review-c59a138.md`：屬保存上一份報告（b64881e），無需審查內容。

### 受影響範圍

- 增量只改 Markdown，沒有程式、測試或設定變更。
- 同檔其他段落沒有引用第 4 步的舊用詞。另外看到兩處沿用「MCP ingest」：第 215-216 行的 `MEMORIA_MCP_STRICT` 說明（407c40b 前就存在），以及 README 步驟 2 證據第 63 行。兩處都不在增量內，也不受這次修改影響。依流程契約 2.8，不另提建議。

其餘沿用 review-c59a138.md。

### 豁免、待確認與限制

- 沒有 Gate 豁免，README 的 TBD-1～TBD-5 都已解決。
- 本輪新增的限制：無。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
