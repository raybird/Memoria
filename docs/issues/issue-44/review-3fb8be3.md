# 審查報告
- 範圍：完整交付範圍
- Reviewed BASE SHA：bbee13a38561e450a82295bcfed6b07f0371689f
- Reviewed HEAD SHA：3fb8be34862051592e53f7bb9644c65d4c1d7498
- Reviewed patch-id：a7b4a7f47774ad893a247dfdf40fb6d9eac122b6。我用 `git diff bbee13a 3fb8be3 | git patch-id --stable` 重算，結果一致；`git merge-base main 3fb8be3` 是 bbee13a。
- 獨立 reviewer：Claude（獨立 reviewer subagent，未參與實作）
- 增量覆審：上一份報告是 review-1598853.md，增量範圍 `1598853..3fb8be3`。這輪處理上一份 PASS 的建議，使用者的選擇是 SHOULD FIX 1 走做法 (a)、NICE TO HAVE 1 修正、NICE TO HAVE 2 修正，結論記在 README 待確認事項 TBD-2～4。
  - 增量覆審的三項條件都成立：
    - 1598853 有綁定它、記完整範圍的 PASS 報告，它是 3fb8be3 的祖先，中間沒有 merge 提交，也沒有改寫歷史。
    - merge-base 仍是 bbee13a。
    - 協調者把上一份報告和新範圍一起交給我。
  - 增量沒有夾帶其他修改：
    - eb1c334 只新增報告，並改 README 的 `## 現況` 和 Timeline，屬記帳提交。
    - 3fb8be3 的改動都對應三項建議：CHANGELOG、repo.ts、index.ts、測試，以及 README 的步驟完成證據、TBD-2～4 和 Timeline。

## 問題與風險

### MUST FIX
無。

### SHOULD FIX
1. **`shortRev` 在 SHA-256 的 repo 會印出被截壞的 SHA，非 merge 類型的人看輸出跟改動前不一樣。這個問題是本輪增量才引入的。**
   - 位置：`src/cli/commands/repo.ts:21`。正規式 `/^[0-9a-f]{40}/` 寫死 SHA-1 的長度。遇到 64 碼的 SHA-256，它只把前 40 碼換成 8 碼，後面 24 碼原樣留著。
   - 實測：在 scratch 用 `git init --object-format=sha256` 建 repo，`repo add`、`sync`、`summarize --range`、`--merge` 都能正常執行。
     - commit_range 的 base：1598853 印 `6e095eb2..f0069b78`，HEAD 印 `6e095eb2aef2f345f4650505fade6aaa..f0069b78`。
     - merge：HEAD 印 `2b067d5d157073b26ccffa8398ddead0^1..2b067d5d`。
     - 兩個印出來的字串都不是真正 SHA 的前綴，拿去下 git 命令會失敗。
   - 影響：只有人看的 `--pending` 輸出受影響，`--json`、存值和 context 都沒受影響。SHA-1 的 repo（預設）完全照舊。README 步驟 2 寫的「其他類型照舊印存下的 base」只在 SHA-1 的 repo 成立。
   - 建議：
     - 改成 `rev.replace(/^[0-9a-f]+/, (sha) => sha.slice(0, 8))`，或另用 `^[0-9a-f]{40}(?:[0-9a-f]{24})?`。
     - 可另補一條 SHA-256 fixture 的斷言。
   - 不阻擋 PASS。要不要現在修由使用者決定：修了要再做一輪增量覆審；不修可以記進待確認事項。

### NICE TO HAVE
無。

## 已查核維度

- **三項建議都已處理，且與使用者的選擇一致**
  - TBD-2，SHOULD FIX 1 做法 (a)：CHANGELOG `[Unreleased]` 的 Compatibility and upgrade 只加了一句，`src/core/git/summary-pipeline.ts` 在增量裡沒有改。這和「不改程式」一致。
  - TBD-3，NICE TO HAVE 1：人看的 `--pending` 改印 `contextBaseOf` 的結果，JSON 的 `range.base_sha` 照存值輸出（`memoria.ts` 沒改），和規格的「不做」清單一致。
  - TBD-4，NICE TO HAVE 2：補了先 `--merge` 再 sync 的骨架統計斷言和去重斷言。
  - 增量裡沒有建議以外的改動。
- **`src/cli/commands/repo.ts`**
  - SHA-1 的 repo：
    - merge 印 `{8 碼}^1..{8 碼}`，由測試斷言 `AC-1 human --pending prints the range its counts come from` 驗證。
    - commit_range、branch、release 的 `contextBaseOf` 直接回傳存下的 base。base 是 40 碼時，`shortRev` 和舊的 `shortSha` 一樣取前 8 碼。base 是 null、undefined（`?? null`）或空字串時都印 `-`，和舊行為一樣。
  - SHA-256 的 repo 輸出有變，見 SHOULD FIX 1。
- **barrel 匯出**
  - `contextBaseOf` 從 `src/core/index.ts` 匯出，CLI 從 `../../core/index.js` 匯入，與 brief.ts、export.ts、doctor.ts 的寫法相同，符合 AGENTS.md「New callers of core use the barrel」。
  - `memoria.ts` 直接匯入 summary-pipeline 的既有寫法，增量沒有改動。
- **有沒有其他地方依賴人看的輸出格式**
  - 我在 HEAD 的 scripts、docs、skills 裡用 `git grep` 找 `Pending summaries`、`{8碼}..` 這類格式、不帶 `--json` 的 `--pending`。
  - 讀人看輸出的只有 `test-repo-summary.sh:410` 這條新斷言。OPERATIONS.md 和 DEPLOYED_REFERENCE 只描述範圍語意，不依賴輸出格式，所以沒有受影響的文件或測試。
- **新斷言的紅燈是真的，期望值也獨立**
  - 做法：在 scratch 用 HEAD 的測試搭配舊版 src 各建一份副本。`assert_eq` 改成不中止並計數，build 後再跑。
  - 1598853 的 src：只有人看輸出那一條失敗，期望 `d01c2bb3^1..d01c2bb3`，實得 `c845c7b8..d01c2bb3`，也就是存下的 merge-base。其餘全部通過，和 README 寫的一致。
  - bbee13a 的 src：
    - `AC-1 --merge skeleton counts…` 失敗，實得 `1 3 commit(s), 2 file(s) changed (+80/-0)`。
    - 人看輸出那一條也失敗。
    - AC-1、AC-2 原有的 8 條照舊失敗，失敗形態和上一份報告相同。
    - `AC-3 sync after --merge adds no second summary` 通過，所以它守的是 issue-20 的既有去重，不是新行為，README 也是這麼寫的。
  - 期望值都不是從被測程式算出來的：
    - 範圍取自 `git rev-parse` 的結果加固定字尾。
    - 骨架統計從 fixture 手推（merge 加 `feat3-1` 兩個提交，一個 40 行的檔案）。
    - 去重用直接查 DB 的計數。
  - 新增的 M3 fixture 插在 AC-2 之前，會改變 AC-2 分支的起點，但 AC-2 判斷的是 merge-base 之後的內容，前提沒有變。bbee13a 的 src 下 AC-2 仍然失敗、形態相同（多出 `tgt-4`），HEAD 下則通過。
- **CHANGELOG 新增那句和程式一致**
  - 增量沒有改 `summary-pipeline.ts`。
  - `summarizeExplicitRange` 會把 type 傳到 `createRangeSummary`，再由 `contextBaseOf` 取 `B^1`。
  - 覆蓋判定原本就對 merge 類型用 `^1`，上一份報告已經實測確認。
  - 「Give a merge commit as the head」也涵蓋了 head 是 root commit 時會報錯的情況。
- **README**
  - TBD-2～4 的狀態都寫成 `已解決（2026-11-30 使用者選…）：結論`，用的是允許值，結論、理由（使用者的選擇）和日期都在狀態欄。影響欄只寫關聯的 AC 編號。
  - `## 現況`、`## 待確認事項`、`## Timeline` 都不含 `<`，行首也沒有不允許的粗體或 `[`（`**現行 review**` 除外）。
  - `## 現況` 位在 `## 概述` 之後。
  - `## 驗收條件` 和 bbee13a 相比，只有 `**核准 commit**` 回填成 bbee13a，增量沒有動到。
- **公開 repo**：增量 diff 和 HEAD 的相關檔案裡，沒有外部專案真名，也沒有 `/home/`、`/Users/` 這類個人絕對路徑。
- **測試**
  - 在 HEAD 的 `git archive` 副本跑，node_modules 用 symlink，所有命令都加 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME` 前綴。
  - `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`bash -n scripts/test-repo-summary.sh` 都 exit 0。
  - `pnpm run release:docs-check` 通過（v1.41.1）。
  - CI repo 組 8 支全部 exit 0：test-repo-git-exec、test-repo-registry、test-repo-sync、test-repo-events、test-repo-summary（issue-44 段 13 條全部通過）、test-repo-promotion、test-repo-edge、test-repo-noninvasive。
- **本輪新增的限制**
  - SHA-256 的檢查只在 scratch 手動實測，沒有寫成測試。
  - 沒有重跑 GitNexus impact，以 README 的紀錄為準（`registerRepoCommand` 是 LOW）。
  - 沒有碰 ~/.memoria，repo 工作目錄維持乾淨。
- 其餘沿用 review-1598853.md

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
