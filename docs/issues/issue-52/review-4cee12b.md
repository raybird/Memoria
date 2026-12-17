# 審查報告
- 範圍：完整交付範圍（增量覆審）
- Reviewed BASE SHA：bd8d1ea45ca2c5742f785dff6af31a26aa302b49
- Reviewed HEAD SHA：4cee12b54b38d7bc5d151e8e335358c980a00981
- Reviewed patch-id：fcc975b785568566491f1df500eeaf7c583fa159
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，沒有參與本 issue 的規劃與實作
- 增量覆審：上一份報告 review-4eaedb3.md（PASS），增量範圍 `4eaedb3..4cee12b`，只為處理使用者選擇修正的 NICE TO HAVE 3、5

審查日期：2026-12-17。

## 問題與風險
- MUST FIX：無。
- SHOULD FIX：無。
- NICE TO HAVE 1（增量引入，措辭精確度）：`docs/OPERATIONS.md:330` 寫 UI 記憶搜尋「runs one recall per project at `top_k` 50」。實際行為依 `src/core/memoria.ts:329`、`:332` 而定：
  - 有勾 environment 時，每個 environment project 各跑一次。
  - 沒勾 environment 時，對 `input.project` 只跑一次，沒指定 project 就是對全部資料跑一次。
  - 「per project」可能被讀成「每次搜尋都跑遍所有 project」，建議改成「one recall per project searched」。對報告的解讀影響很小，不阻擋。

## 已查核維度
- 驗收與證據：
  - 增量只動文件：`git diff --quiet 4eaedb3 4cee12b -- src scripts tests package.json` 確認沒有任何程式、測試或腳本變更，所以上一份報告的程式測試結果全部沿用，不需重跑。
  - 範圍與 patch-id：`git merge-base main HEAD` 仍是 bd8d1ea，`git diff bd8d1ea 4cee12b | git patch-id --stable` 得到 fcc975b785568566491f1df500eeaf7c583fa159，HEAD 為 4cee12b。
  - 在新 HEAD 執行 `pnpm run release:docs-check`，結果為 `Release doc sync check passed for v3.0.0`。
- 上一份建議逐項確認：
  - NICE TO HAVE 3（UI 搜尋稀釋 `returned`）已修好。`docs/OPERATIONS.md` 的 Sample 段新增說明，我逐點對照程式：
    - UI 搜尋確實經過 recall：`src/ui/router.ts:61` → `searchMemories`（`src/core/memoria.ts:323`）→ `this.recall(..., top_k: 50)`（`:332`）。
    - `wiki file-query` 確實經過 recall：CLI `src/cli/commands/wiki.ts:44` 與 HTTP `src/server.ts:489` → `fileQuery`（`src/core/memoria.ts:392`）→ `this.recall` 一次（`:395`）。
    - 兩者的回傳都不帶 `recall_id`：`searchMemories` 的 extra 只有 confidence_basis、route_mode、fallback_used；`fileQuery` 只回 data、evidence、confidence。呼叫端拿不到 id，所以不會被回報，也進不了 `returned_scored` 與比率。文件說法正確。
    - 「只拉高召回次數與 `returned`」和 `queryRecallEffectiveness` 的計算一致。
    - 唯一的措辭精確度問題見上方 NICE TO HAVE 1。
  - NICE TO HAVE 5（SPEC.md）已修好：`SPEC.md` 的 `stats` 旗標改為 `(--zero-utility, --effectiveness)`，和 CLI 一致。
- 受影響之處：增量沒有改動任何程式，上一份報告對程式行為、測試與失敗面的結論都不受影響。
  - `implementation-plan.md` 步驟 6 新增的一行記錄了這次修正，並寫明 NICE TO HAVE 2、4 不處理，和實際差異一致。
  - 記帳提交 776d6ca 只動 README 與新增的 review-4eaedb3.md：狀態、`## 現況`、TBD-4、Timeline。`## 現況` 位在 `## 概述` 之後（README 第 28 行），符合 document-types 的位置要求。TBD-4 照實記下 tag 併入 release 的結論。
- 需求、架構、安全、品質：增量只有文件，沒有新增依賴、命令或 HTTP 變更，也沒有新的重複邏輯或過度設計。
- 豁免、待確認與限制：
  - 本輪沒有重跑程式測試，理由是增量沒有程式變更。
  - 776d6ca 是記帳變更的判定，依協調者以 verify-artifact.py 確認的結果，再加上我人工讀 diff 核對；我沒有自己執行 verify-artifact.py。
  - 其餘沿用 review-4eaedb3.md。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
