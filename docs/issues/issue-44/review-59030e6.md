# 審查報告
- 範圍：完整交付範圍
- Reviewed BASE SHA：bbee13a38561e450a82295bcfed6b07f0371689f
- Reviewed HEAD SHA：59030e6082b0594879f25cb015d8a3e7e578f976
- Reviewed patch-id：e34cc878ce94b1bc0fca02e721478aada4023424。我用 `git diff bbee13a 59030e6 | git patch-id --stable` 重算，結果一致；`git merge-base main HEAD` 是 bbee13a。
- 獨立 reviewer：Claude（獨立 reviewer subagent，未參與實作）
- 增量覆審：上一份報告 review-3fb8be3.md，增量範圍 `3fb8be3..59030e6`；處理上一份 PASS 的建議（使用者選：SHOULD FIX 1 修正，結論記在 README 待確認事項 TBD-5）
  - 增量覆審的三項條件都成立：
    - review-3fb8be3.md 綁定 3fb8be3，記的是完整範圍，判定 PASS。3fb8be3 是 HEAD 的祖先（`git merge-base --is-ancestor` 成立），`3fb8be3..HEAD` 沒有 merge 提交，也沒有改寫歷史。
    - merge-base 仍是 bbee13a。
    - 協調者把上一份報告和新範圍一起交給我。
  - 增量沒有夾帶其他修改，適用「只處理建議後的增量覆審」：
    - 1c4454a 是記帳提交：新增 review-3fb8be3.md（和 HEAD 的版本逐字相同），README 只改 `**現行 review**` 和一列 Timeline。
    - 59030e6 只改 `src/cli/commands/repo.ts` 的 `shortRev`（+3/-2，含註解）和 `scripts/test-repo-summary.sh`（+29/-0），README 只加步驟 2 的完成證據、TBD-5 和一列 Timeline。三處都對應 SHOULD FIX 1。

## 問題與風險
### MUST FIX
無。

### SHOULD FIX
無。

### NICE TO HAVE
無。

## 已查核維度

- **SHOULD FIX 1 已修好，做法和使用者選的「修正」一致**
  - `src/cli/commands/repo.ts:22` 的正規式從 `/^[0-9a-f]{40}/` 改成 `/^[0-9a-f]+/`，就是上一份報告建議的第一種寫法。
  - 註解補了一句說明 SHA-256 的 64 碼也能縮短，和程式行為一致。
  - 增量裡沒有和這項建議無關的程式改動，`shortSha`、`contextBaseOf`、JSON 輸出都沒動。
- **`shortRev` 新正規式的各種輸入**（在 node 裡直接跑同一個函式確認）
  - SHA-1 40 碼印成 8 碼，帶 `^1` 時印成 8 碼加 `^1`。
  - SHA-256 64 碼印成 8 碼，帶 `^1` 時印成 8 碼加 `^1`。
  - null、undefined、空字串都印 `-`，和改動前一樣。
  - 會不會有新的誤判：遇到開頭是十六進位、長度不固定的非 SHA 字串（例如 `deadbeef1234-fix`）時，新寫法會截掉一段。但現有呼叫只有 `repo.ts:228` 一處，傳入的是 `contextBaseOf` 的結果，來源只有兩種：
    - merge：`{head_sha}^1`，head_sha 來自 rev-parse。
    - 其他類型：存下的 base_sha。
  - 我在 `summary-pipeline.ts` 逐一追過所有寫入 base 的地方：
    - `planCommitRanges` 的 `group.baseSha`，來自掃描到的提交 SHA。
    - `mergeBase` 的結果和 `parents[0]`。
    - 上一次發版的 `previous?.commitSha`。
    - `summarizeExplicitRange` 會先 `rev-parse "${baseSha}^{commit}"` 再存。
  - 存進去的都是 git 輸出的完整小寫 SHA 或 null，不會出現分支名或使用者原樣輸入的字串，所以現有路徑不會誤判。
  - `src/` 裡沒有其他寫死 40 碼的正規式（用 `grep '{40}'` 確認）。
- **新斷言的紅燈是真的，期望值也獨立**
  - 做法：在 scratch 建兩份 `git archive 59030e6` 的副本。其中一份把 `src/` 換成 3fb8be3 的版本，`assert_eq` 改成不中止並計數，build 後跑 HEAD 的 `test-repo-summary.sh`。
  - 結果和 README 步驟 2 寫的一致，共 2 條失敗，其餘 84 條通過；HEAD 是 86 條全過：
    - `SHA-256 merge prints its 8-character context range` 失敗，實得 `8e47131aa3d6f76740288aedcc99c6ae^1..8e47131a`，也就是 32 碼加 `^1`。
    - `SHA-256 every pending range prints 8-character ids` 失敗，實得 `2`。merge 和 commit_range 兩行都不符，commit_range 那行是 `3c05e54d…（32 碼）..6dca4dd3`。
    - `SHA-256 fixture has a pending commit range to check` 通過，它只是前提檢查。
  - 期望值不是從被測程式算出來的：merge 那條取 `git rev-parse HEAD` 的前 8 碼加固定的 `^1..`，格式那條是固定的正規式。
- **commit range 只驗格式的理由成立，格式斷言也不會空洞通過**
  - 理由：fixture 的提交都在同一秒內建立。和 `newest_range`（`test-repo-summary.sh:330`）註解寫的一樣，range planner 選出的兩端無法預測。我實際跑出的 commit_range 是 `files=1 (+0/-40)`，兩端也確實不是直覺上的 base 到 head，所以固定兩端的值會讓測試不穩定。
  - 空洞通過的風險：格式斷言用 `grep -cvE` 計算不符的行數，完全沒有行時也會得到 `0`。不過另外兩條斷言擋住了這個情況：
    - 前一條要求至少有一行 `[commit_range]`。
    - merge 那條要求 `[merge]` 那一行剛好印出指定的範圍。
  - 格式斷言的 `- sum_` 過濾對得上 id 前綴（`git-summary.ts:248` 的 `sum_`），所以至少會檢查 merge 和 commit_range 這兩行。
  - fixture 用 `--object-format=sha256`，本機 git 是 2.53.0。CI 的 Ubuntu／macOS runner 上的 git 都夠新，可以建 SHA-256 repo。
- **README**
  - TBD-5 的狀態寫成 `已解決（2026-11-30 使用者選修正）：正規式改成不限長度，補 SHA-256 fixture 的斷言`。用的是允許值 `已解決`，結論、理由（使用者的選擇）和日期都在狀態欄，影響欄只寫 AC-1、AC-3，符合 docs/AGENTS.md「待確認事項」的寫法。
  - `## 現況`、`## 待確認事項`、`## Timeline` 都不含 `<`，行首也沒有不允許的粗體或 `[`（`**現行 review**` 除外）。`## 現況` 仍在 `## 概述` 之後。
  - 步驟 2 新增的完成證據寫的是 `{head 8 碼}`、`{32 碼}` 這類佔位字，沒有用 `<`。內容和我重跑紅燈的結果一致（merge 失敗、格式有 2 行不符、其餘通過；numstat `29 0`）。
  - `## 驗收條件` 和 bbee13a 相比，只有 `**核准 commit**` 從 `待提交` 回填成 bbee13a 的完整 SHA。
- **CHANGELOG 不用改**：`shortRev` 是 3fb8be3 才加的，還沒發版，這次修的是同一個未發布範圍內的問題，對使用者來說沒有和已發布版本不同的行為。
- **公開 repo**：增量 diff 裡沒有外部專案真名，也沒有個人絕對路徑。唯一的 `/home/` 出現在 review-3fb8be3.md，是在說明檢查了哪種路徑格式，不是實際路徑。
- **測試**
  - 在 HEAD 的 `git archive` 副本跑，node_modules 用 symlink，所有命令都加 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME` 前綴。
  - `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`bash -n install.sh`、`bash -n scripts/test-repo-summary.sh` 都 exit 0。
  - `pnpm run release:docs-check` 通過（v1.41.1）。
  - CI repo 組 8 支全部 exit 0：test-repo-git-exec、test-repo-registry、test-repo-sync、test-repo-events、test-repo-summary（SHA-256 段 3 條都通過）、test-repo-promotion、test-repo-edge、test-repo-noninvasive。
  - `git diff --numstat bbee13a 59030e6 -- scripts/` 是 `116 0`，測試檔整個範圍都只有新增行。
- **本輪新增的限制**
  - 沒有重跑 GitNexus impact。`shortRev` 只有 `repo.ts:228` 一個呼叫點，是用 grep 確認的。
  - 沒有碰 ~/.memoria，repo 工作目錄維持乾淨（`git status --porcelain` 為空）。scratch 副本放在 session 暫存目錄，跑完不保留。
- 其餘沿用 review-3fb8be3.md

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
