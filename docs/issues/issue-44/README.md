# Issue 44 - merge 摘要的 context 只算這次合併實際帶進的提交 (Small)

## 概述

2026-11-30 補寫下游專案的 merge 摘要時發現：`repo summarize --pending` 給 merge 的 context 會把目標分支在分支期間自己的提交一起列出。

- **原因**：merge 摘要存的 base 是兩個父提交的 merge-base（`src/core/git/summary-pipeline.ts` 的 sync 路徑與 `summarizeMergeCommit`），產生 context 的 `buildRangeContext` 用 `base..head` 取提交清單、變更檔案、diffstat 與 diff。分支開出去之後目標分支若有前進，那些提交也落在 `base..head` 裡，但它們在合併前就已經在目標分支上，不是這次合併帶進來的。
- **影響範圍**（2026-11-30 以本機 Memoria 的 422 份 merge 摘要實測）：254 份的 `base..head` 比 `<merge>^1..<merge>` 多，最多的一份列出 558 個提交，實際帶進 3 個（downstream-a）；downstream-b 有一份 295 比 14。
- **造成的錯誤**：
  - 294 份已補寫的摘要中，43 份提到只出現在膨脹部分的 issue 編號，抽查常見「同範圍另含 #… 等他單提交」這類不正確的結尾。部署的 `DEPLOYED_REFERENCE.md` 要求「When the merged range carries commits of another issue, say so」，context 膨脹時這條規則會引導 agent 寫進去。決策欄位沒有受影響，同一條規則要求排除其他 issue 的決策。
  - deterministic 骨架的統計也被灌大（例如「60 commit(s), 113 file(s) changed (+4083/-2171)」，實際帶進 16 個提交）。
  - `--with-diff` 有 `maxDiffBytes`（預設 200,000 bytes）上限，目標分支的提交一多，真正屬於這次合併的 diff 可能被截掉。
- **既有的正確做法**：`dismissCoveredCommitRanges` 已經只算 `<merge>^1..<merge>`，註解寫明原因。

不做：

- 不改存下來的 `base_sha`、`range_fingerprint` 與 recall 命中的 `hit.source.base_sha`。fingerprint 改變會讓同一個 merge 產生第二份摘要（[issue-20](../issue-20/README.md)，project.md 地雷 M-2）。
- 不重寫歷史摘要。可能受影響的 43 份多半只多一句結尾，決策沒有被污染，逐份重查的成本不值得，列為已知限制。2026-11-30 本機沒有 pending 的 merge 骨架，不需要處理舊骨架的文字。

## 現況

**現行 review**: review-59030e6.md

## 涉及檔案

- `src/core/git/summary-pipeline.ts` - merge 的 context 範圍：新骨架（`createRangeSummary`）與覆蓋判定（`dismissCoveredCommitRanges`）共用同一個 helper，範圍規則只定義一次
- `src/core/memoria.ts` - `repoPendingSummaries` 重建 context 時套用同一個 helper（CLI `--pending` 與 HTTP `GET /v1/repos/:ref/summaries/pending` 都走這裡）
- `skills/memoria-memory-sync/deployed/DEPLOYED_REFERENCE.md` - 其他 issue 提交的寫法改成只看這次合併帶進的提交
- `docs/agents/architecture.md` - repo 段補一句 merge context 的範圍
- `CHANGELOG.md` - `[Unreleased]` 的 Fixed
- `scripts/test-repo-summary.sh` - 預期：回歸測試；既有的覆蓋判定段已經有「分支開出後目標分支前進」的情境，execute-task 依既有斷言位置選定

## 驗收條件

1. **AC-1**：merge 的 context 只含這次合併帶進的提交。目標分支在分支開出後有自己的提交時，`repo summarize --pending --json` 對該 merge 回傳的 `context.commits`、`context.changed_files`、`context.diffstat` 只反映 `<merge>^1..<merge>`，`--with-diff` 的 `context.diff` 是 `<merge>^1` 到 merge 的差異；sync 與 `repo summarize --merge` 新建的骨架，標題與摘要裡的提交數、檔案數與增減行數也只算這些提交。
   - 失敗路徑：context 或骨架仍列出目標分支在分支期間自己的提交或檔案。
2. **AC-2**：分支中途把目標分支合併回來，之後再合併回目標分支時，AC-1 同樣成立：context 不含目標分支的提交，也不含那個回合併（back-merge）帶進分支的目標分支提交；分支自己的提交都在。
   - 失敗路徑：漏掉分支自己在回合併前後的任一個提交，或列出目標分支的提交。
3. **AC-3**：其他行為不變。
   - 同一個 merge 的 `git_summary_ranges.base_sha` 與 `range_fingerprint` 和改動前相同；先 sync 後 `--merge`、先 `--merge` 後 sync 都不產生第二份摘要（issue-20 的既有斷言照常通過）。
   - commit_range、branch、release 摘要的 context 與改動前相同。
   - 寫回 merge 後自動略過的 commit range 與改動前相同（`dismissed_covered` 斷言照常通過）。
   - `scripts/test-repo-summary.sh`、`scripts/test-repo-promotion.sh` 與 CI 的 repo 組照常通過。
   - 失敗路徑：既有測試的斷言需要改值才能通過；或同一個 merge 出現兩份摘要。
4. **AC-4**：文件。`DEPLOYED_REFERENCE.md` 改成「這次合併帶進的提交（`--pending` 的 context）含其他 issue 的提交時才寫出來」；`docs/agents/architecture.md` 寫明 merge 的 context 範圍是 `<merge>^1..<merge>`，存下的 base 仍是 merge-base；CHANGELOG 寫明修正，並說明已寫入的摘要不會自動更正。
   - 失敗路徑：部署的 REFERENCE 仍把 merge-base 起算的範圍當成「merged range」。

- **核准日期**: 2026-11-30
- **核准 commit**: `bbee13a38561e450a82295bcfed6b07f0371689f`
- **核准來源**: 2026-11-30 使用者對修正範圍（merge context 與骨架統計改用 `<merge>^1..<merge>`、改 REFERENCE 規則、補測試、不重寫歷史摘要）回覆「好要修」；2026-11-30 使用者看過 AC-1～4 後回覆「核准」

## 風險與首要驗證

- **最大風險**：改到所有摘要共用的路徑。`createRangeSummary` 的 GitNexus impact 是 CRITICAL（d=1 有 sync、branch、explicit range、merge、tag 五個呼叫者），`MemoriaCore.repoPendingSummaries` 是 HIGH（CLI 與 HTTP）。改錯會讓其他類型摘要的 context 跟著變，或把 merge 存下的 base 改掉，使 fingerprint 改變、同一個 merge 出現兩份摘要。
- **風險等級與理由**：Medium。只改 merge 這一種類型的 context 範圍，正確的範圍已在 `dismissCoveredCommitRanges` 用過；但經過的函式是所有摘要共用的，失敗會造成有限度的返工（重複摘要要手動 dismiss）。
- **首要驗證**：先寫 AC-1 的斷言並以現行程式取得紅燈：在「分支開出後目標分支前進」的 fixture 上，`--pending` 對 merge 的 `context.commits` 含目標分支的提交。同時確認 AC-3 的既有斷言（issue-20 去重、`dismissed_covered`）在現行程式全綠，作為改動後的對照。
- **選擇理由**：紅燈證明測試抓得到膨脹；既有斷言是改動不影響 fingerprint 與其他類型的回歸網。
- **完成證據**：步驟 1 的紅燈：以 main `bbee13a` 的程式，AC-1、AC-2 的 8 條斷言全部失敗，形態都是多列目標分支的提交或檔案（例如 context 提交多了 `tgt-1,tgt-2`，骨架是 `4 commit(s), 3 file(s) changed (+120/-0)`）；AC-3 的 2 條新斷言與 `test-repo-summary.sh`、`test-repo-promotion.sh` 的既有斷言都通過。

## 實作與驗證步驟

以下測試命令都加上 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME` 前綴；每次換程式版本都先 `pnpm run build`，因為 `./cli` 優先用 `dist/cli.mjs`。

1. ✅ **紅燈** — 為 AC-1、AC-2 寫斷言：目標分支前進後的 merge，以及分支中途回合併目標分支的 merge；各斷言 `--pending` 的 context 與新骨架的統計。相依：驗收條件核准。
   - 完成判準：AC-1、AC-2 的斷言以現行程式失敗，失敗形態是列出目標分支的提交；AC-3 的既有斷言以現行程式通過。
   - 完成證據：✅ 2026-11-30。斷言加在 `scripts/test-repo-summary.sh` 的 issue-44 段，用獨立的 fixture repo：AC-1 是分支 `feat` 一個提交、main 之後再兩個提交再合併；AC-2 是分支 `feat2` 中途合併 main 回來、main 又前進一次再合併。期望值是手推的：AC-1 帶進 merge 與 `feat-1` 兩個提交、`feat-1.txt` 一個 40 行的檔案；AC-2 帶進兩個 merge 與 `feat2-a`、`feat2-b`，兩個檔案共 80 行。AC-3 另加兩條：存下的 base 等於 `git merge-base` 兩個父提交，sync 之後 `--merge` 回傳同一份摘要、`created` 為 0。
     - 被測的程式是 main `bbee13a`。先 `pnpm run build`，再跑 `bash scripts/test-repo-summary.sh`：exit 1，停在第一條 issue-44 斷言，context 提交是 `Merge branch 'feat',feat-1,tgt-1,tgt-2`。
     - 為了看到每一條斷言，另把 `assert_eq` 的 `exit 1` 改成 `return 0`，複製成 `scripts/zz-red44.sh`，跑完即刪除：AC-1、AC-2 的 8 條全部失敗，都是多列目標分支的提交或檔案（AC-1 的檔案是 `feat-1.txt,tgt-1.txt,tgt-2.txt`、diffstat `3/120/0`、diff 含 `tgt-`、骨架 `4 commit(s), 3 file(s) changed (+120/-0)`；AC-2 多了 `tgt-4`，骨架 `5 commit(s), 3 file(s) changed (+120/-0)`）。AC-3 的 2 條以及這支檔案既有的斷言都通過。`bash scripts/test-repo-promotion.sh` exit 0。
     - 單迴圈合併：沒有單元測試框架，`--pending` 與骨架都是從 CLI 觀察到的外部行為，這一層已經涵蓋 context 範圍，沒有另一層保障被遺漏。
2. ✅ **context 範圍** — 定義 merge 的 context 範圍一次，新骨架、`--pending` 重建與覆蓋判定都使用它；存下的 base 不變。改動前跑 GitNexus impact。相依：步驟 1。對應 AC-1～3。
   - 完成判準：AC-1、AC-2 綠燈；AC-3 的既有斷言不改值即通過；merge 範圍規則在程式裡只有一處。
   - 完成證據：✅ 2026-11-30。改動前跑 GitNexus impact：`createRangeSummary` 是 CRITICAL（d=1 是 `runSummaryPipeline`、`summarizeBranch`、`summarizeExplicitRange`、`summarizeMergeCommit`、`summarizeTag`），`MemoriaCore.repoPendingSummaries` 是 HIGH（CLI 的 repo 命令與 HTTP），`dismissCoveredCommitRanges` 是 HIGH（`repoSubmitSummary`）；只有 merge 類型的行為改變，使用者在建立 issue 時已被告知 CRITICAL 與 HIGH。`src/core/git/summary-pipeline.ts` 新增 `contextBaseOf`：merge 回傳 `<merge>^1`，其他類型回傳存下的 base。`createRangeSummary`（新骨架）、`MemoriaCore.repoPendingSummaries`（`--pending` 與 HTTP）與 `dismissCoveredCommitRanges` 都改用它，覆蓋判定原本寫死的 `^1..` 改成共用 helper，行為不變。存下的 base 與 `range_fingerprint` 沒有改。`pnpm run check` 通過，`bash scripts/test-repo-summary.sh` exit 0，issue-44 段 10 條全部通過，issue-20 與 `dismissed_covered` 的既有斷言沒有改值。
     - 變異測試，每次都先 build 再跑 `bash scripts/test-repo-summary.sh`：新骨架改回用存下的 base，exit 1，停在 `AC-1 skeleton counts only what the merge brought in`；`--pending` 改回用存下的 base，exit 1，停在 `AC-1 context commits are the merge and feat-1`；覆蓋判定改回用存下的 base，exit 1，停在既有的 `merge write-back reports what it covered`（得到 2）。還原後重新 build。三處都各有斷言守住。
   - 精煉：no-op。範圍規則只在 `contextBaseOf` 定義一次，三個呼叫點都只有一行，沒有可以再簡化的地方。
   - 完成證據（review-1598853 修正）：✅ 2026-11-30。
     - TBD-3（人看的 `--pending` 輸出）：改動前跑 GitNexus impact，`registerRepoCommand` 是 LOW，直接呼叫者只有 `src/cli.ts` 的 `run`。`src/core/index.ts` 匯出 `contextBaseOf`；`src/cli/commands/repo.ts` 的範圍改印 `contextBaseOf` 的結果，新增 `shortRev` 把 40 碼 SHA 縮成 8 碼並保留 `^1`，merge 印成 `{head}^1..{head}`，其他類型照舊印存下的 base。斷言 `AC-1 human --pending prints the range its counts come from` 以 `1598853` 的 src 失敗，得到存下的 merge-base（例如 `4e24d242..f4ed0537`），改動後通過。
     - TBD-4（先 `--merge` 的骨架）：`scripts/test-repo-summary.sh` 加一個 merge（分支 `feat3`，main 之後有 `tgt-5`），sync 之前先 `repo summarize --merge`，斷言建立 1 份、骨架是 `2 commit(s), 1 file(s) changed (+40/-0)`，之後 sync 不產生第二份。以 `bbee13a` 的 src 失敗，骨架是 `3 commit(s), 2 file(s) changed (+80/-0)`；`1598853` 起通過，所以這條是補持久的證據，不是新的行為。
     - 紅燈都用 `assert_eq` 改成不中止的副本 `scripts/zz-red44b.sh` 取得，跑完即刪除；換 src 時以 `git stash push -- src` 收起改動、需要時 `git checkout bbee13a -- src`，跑完還原再 build。`1598853` 的 src 只有人看輸出那一條失敗，其餘都通過。
     - 精煉：`shortRev` 只服務這一行，沒有可以再簡化的地方。
   - 完成證據（review-3fb8be3 修正）：✅ 2026-11-30。TBD-5：`shortRev` 的正規式從固定 40 碼改成比對開頭整段十六進位字元，SHA-256 repo 的 64 碼 id 也縮成 8 碼。`scripts/test-repo-summary.sh` 加一個 `git init --object-format=sha256` 的 fixture（一個 merge 與一段 commit range），斷言 merge 印 `{head 8 碼}^1..{head 8 碼}`、fixture 有 pending 的 commit range、每一行範圍都是 8 碼（merge 的起點帶 `^1`）。commit range 的兩端取決於同一秒內建立的提交（見測試的 `newest_range` 註解），所以這條只固定格式。以 `3fb8be3` 的 src 跑不中止的副本 `scripts/zz-red44c.sh`（跑完即刪除）：merge 那條失敗，印出 `{32 碼}^1..{8 碼}`，格式那條有 2 行不符；其餘都通過。修正後 `bash scripts/test-repo-summary.sh` exit 0；`pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`bash -n install.sh`、`pnpm run release:docs-check` 與 CI repo 組 8 支全部 exit 0；`git diff --numstat 3fb8be3 -- scripts/` 是 `29 0`，只有新增行。
3. ✅ **文件與回歸** — REFERENCE、architecture.md、CHANGELOG；跑 CI 的 repo 組。相依：步驟 2。對應 AC-3、AC-4。
   - 完成判準：repo 組 8 支全綠，`pnpm run check`、build、`node dist/cli.mjs --help`、`pnpm run release:docs-check` 通過；測試檔的改動只有新增行。
   - 完成證據：✅ 2026-11-30。`skills/memoria-memory-sync/deployed/DEPLOYED_REFERENCE.md` 的其他 issue 規則改成只看這次合併或發版帶進的提交，並寫明 merge 的 context 是 `<merge>^1..<merge>`；`docs/agents/architecture.md` 的 repo 段補上 `contextBaseOf` 與存下的 base 為何不變；`CHANGELOG.md` `[Unreleased]` 加 Fixed 一項，Compatibility and upgrade 寫明已寫入的摘要與升級前的骨架文字不會自動更正。`pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`bash -n install.sh`、`bash -n scripts/test-repo-summary.sh`、`pnpm run release:docs-check` 都通過。CI repo 組 8 支（`test-repo-git-exec`、`test-repo-registry`、`test-repo-sync`、`test-repo-events`、`test-repo-summary`、`test-repo-promotion`、`test-repo-edge`、`test-repo-noninvasive`）全部 exit 0；部署的 skill 文件有改，另跑 core 組的 `test-setup-onboarding`、`test-bootstrap`，都 exit 0。`git diff --numstat -- scripts/` 是 `70 0`，只有新增行。
   - 精煉：no-op，文件改動沒有可再精簡之處。
   - 完成證據（review-1598853 修正）：✅ 2026-11-30。CHANGELOG 的 Compatibility and upgrade 加一項，寫明 `repo summarize --range A..B --type merge` 也把 head 當成 merge、context 與骨架取 `B^1..B`（TBD-2）。在修正後的工作區重跑 `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`bash -n install.sh`、`pnpm run release:docs-check` 與 CI repo 組 8 支，全部 exit 0；`git diff --numstat -- scripts/` 是 `17 0`，只有新增行。scripts 裡讀人看 `--pending` 輸出的只有 `test-repo-summary.sh` 本身，`test-repo-edge.sh`、`test-repo-noninvasive.sh` 只用 `--json`。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|---|---|---|---|
| TBD-1 | 已寫入的 merge 摘要可能含錯誤的「同範圍另含 #…」結尾（2026-11-30 實測 43 份提到只在膨脹部分出現的 issue 編號，是上限估計） | 不影響本次交付（2026-11-30）：追蹤：無。使用者同意的範圍不含重寫歷史摘要；錯誤只在摘要結尾的說明，決策欄位沒有受影響，之後要更正某一份時重送 payload，recall 會跟著更新 | 無 |
| TBD-2 | review-1598853 SHOULD FIX 1（需決策）：`repo summarize --range A..B --type merge` 的 context 與骨架也改成 `B^1..B`，指定的 base 被忽略；head 是 root commit 時 git 報錯，而且已先寫入一列 range。覆蓋判定改動前就這樣解讀 merge 類型 | 已解決（2026-11-30 使用者選做法 (a)「CHANGELOG 補一句」）：接受「merge 類型表示 head 是 merge」的語意，CHANGELOG 寫明這條規則；不改程式 | AC-1、AC-4 |
| TBD-3 | review-1598853 NICE TO HAVE 1：人看的 `--pending` 輸出印存下的 merge-base 到 head，統計卻是 head 的第一個父提交到 head 的數字 | 已解決（2026-11-30 使用者選修正）：merge 類型改印 context 實際用的範圍，JSON 的 `range.base_sha` 依規格維持存值 | AC-1 |
| TBD-4 | review-1598853 NICE TO HAVE 2：AC-1 包含 `repo summarize --merge` 新建的骨架，測試只斷言 sync 建立的骨架 | 已解決（2026-11-30 使用者選修正）：補先 `--merge` 再 sync 的統計與去重斷言 | AC-1、AC-3 |
| TBD-5 | review-3fb8be3 SHOULD FIX 1：`shortRev` 寫死 SHA-1 的 40 碼，SHA-256 repo 的人看 `--pending` 輸出會印出被截壞的 id，連 commit range 都和改動前不同 | 已解決（2026-11-30 使用者選修正）：正規式改成不限長度，補 SHA-256 fixture 的斷言 | AC-1、AC-3 |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-11-30 | 補寫下游 merge 摘要時發現 context 膨脹；實測 422 份 merge 摘要有 254 份受影響。使用者同意修正範圍，建立本 issue，驗收條件待核准 |
| 2026-11-30 | 使用者核准 AC-1～4 |
| 2026-11-30 | 步驟 1～3 完成：紅燈後以共用的 `contextBaseOf` 修正 merge 的 context 範圍，CI repo 組全綠 |
| 2026-11-30 | 獨立審查 review-1598853：PASS，SHOULD FIX 1 項（需決策）、NICE TO HAVE 2 項待使用者決定 |
| 2026-11-30 | 使用者對 review-1598853 的建議都照建議處理（結論記在 TBD-2～4）；修正後送增量覆審 |
| 2026-11-30 | 增量覆審 review-3fb8be3：PASS，SHOULD FIX 1 項待使用者決定 |
| 2026-11-30 | 使用者對 review-3fb8be3 的建議選修正（結論記在 TBD-5）；修正後送增量覆審 |
| 2026-11-30 | 增量覆審 review-59030e6：PASS，沒有新建議；標記已完成，待合併 |

---
**建立日期**: 2026-11-30  
**分級**: Small  
**風險**: Medium\
**狀態**: 已完成
