# 審查報告
- 範圍：完整交付範圍（issue-45，分支 `issue-45-node-test`，`ce70c48..164b275`，含 1 個提交）
- Reviewed BASE SHA：`ce70c485913987c0fe5d0d8c8b78bfe0c7c7ac56`（= main = merge-base，已用 `git merge-base main HEAD` 核對）
- Reviewed HEAD SHA：`164b2759612062651da65a2867b2c74bb75d457d`
- Reviewed patch-id：`348142f1d3b039266d80efd2a5ffdc340658c42c`（重算 `git diff ce70c48 164b275 | git patch-id --stable`，與提供值相同）
- 獨立 reviewer：Claude（獨立 reviewer subagent，未參與實作）

## 問題與風險

### MUST FIX
無。

### SHOULD FIX

**S-1　`docs/HANDOVER.md` §8 的測試說明已過時（漏改的常青文件）**
- 位置：`docs/HANDOVER.md:265-267`（§8「開發 SOP 速查」，標題在第 259 行）。內容寫「**測試無框架**，全是 `scripts/test-*.sh`」，DoD 也沒有 `pnpm run test:unit`。
- 影響：`docs/agents/project.md:49` 把 §8 當成「地雷位置」，規劃時要先讀。這次改動後，§8 和 `AGENTS.md`、`project.md` 說法互相矛盾。agent 照 §8 做的話，會繼續把純函式測試寫成 bash 腳本，DoD 也會漏跑 `test:unit`。
- 建議：把第 265 行改成「新的純函式／模組測試寫成 `tests/**/*.test.ts`（`pnpm run test:unit`），跨程序／打包／安裝契約仍走 `scripts/test-*.sh`」。第 267 行的 DoD 補上 `pnpm run test:unit`。

**S-2　實作計畫裡「CHANGELOG 不記」的依據與事實不符**（`需決策`）
- 位置：`docs/issues/issue-45/implementation-plan.md:47` 句末：「CHANGELOG 不記：只動開發與 CI，使用者拿到的產物不變（既有 test-pure-functions 也沒記）」。
- 事實：`CHANGELOG.md:406`（`## [1.23.0] - 2026-08-09` 的 `### Changed`）有記這件事：「`scripts/test-pure-functions.sh` joins the CI core group…」。也就是說，引用的前例剛好相反。
- 「產物不變」這一半成立。我在 scratch 用 base 與 HEAD 各 build 一次，`cmp` 結果 `dist/cli.mjs` byte-identical。`npm pack --dry-run` 兩邊都是 32 個檔案，也沒有含 test 的路徑。
- 影響：這不是測試結果造假，驗收判定不受影響。但這段是證據敘述，而且 implementation-plan 在 PASS 後屬於凍結內容，錯的前例會被當成日後「測試基礎設施不記 CHANGELOG」的依據。
- 待決問題：要不要在 `CHANGELOG.md` 的 `## [Unreleased]` 加一行 `### Changed`（比照 1.23.0 的寫法）？
  - 做法 A：補一行 Changed，並把計畫第 47 行改成「已記於 Unreleased」。
  - 做法 B：維持不記，只把括號裡的錯誤前例改成正確理由，例如「CHANGELOG 由發版時人工編寫，屬開發者面向變更，留待發版時決定」。
  - 做法 C：兩處都不改，把更正記進 README `## 待確認事項`，PASS 沿用。
- reviewer 建議：A 或 B 都可以，A 和 1.23.0 的前例一致。注意：A 和 B 都會改到凍結內容，改完要做增量覆審。只想保住這份 PASS 的話選 C。

### NICE TO HAVE

**N-1　沒有任何測試檔時會無聲通過**
- 實測（Node 22.20.0）：`tests/` 不存在或是空目錄時，`node --import tsx --test "tests/**/*.test.ts"` 都 exit 0，`# tests 0`。
- 影響：日後測試檔被搬走、改名成 `.spec.ts`，或萬用字元被改錯，CI 照樣綠燈。
- 建議（可選）：在 `AGENTS.md:121` 的單測指引註明「檔名必須是 `*.test.ts`」。或在 CI 步驟加一個最低測試數的檢查，例如把 TAP 輸出接到 `grep -q '^# pass [1-9]'`。目前只有一支測試、風險低，不改也可以。

**N-2　`AGENTS.md` 的 `## Repository Layout`（第 157 行）沒列 `tests/`**
- 其他章節已經說明了，但列一行 `tests/: node:test unit tests (tests/**/*.test.ts, pnpm run test:unit)` 會比較好找。

**N-3　`skills/memoria-memory-sync/references/REFERENCE.md:55-68` 原本就過時**
- 內容寫「This repository currently has two explicit test scripts」「No Jest/Vitest/Pytest suite is configured」。這不是本次造成的，而且這個檔案會隨 npm 套件發佈（`files` 含 `skills/memoria-memory-sync/`），改它會動到發佈內容。建議另開 issue 處理，不必併在這次。

**N-4　計畫的設計方案寫了「先在 Node 22 實測確認 glob 展開行為」，但完成證據沒有明列**
- 位置：`implementation-plan.md` 前置分析 §2。
- 我補做了：有引號時，Node 22 會同時找到 `tests/top.test.ts` 與 `tests/a/b/deep.test.ts`，不收非 `.test.ts` 的 `tests/a/helper.ts`。只記錄，不要求補。

## 已查核維度

### 驗收與證據
- **核准 commit**：用 acceptance.md 的推導命令 `git log -1 --format=%H -G '^…\*\*核准來源\*\*…' ce70c48 -- docs/issues/issue-45/README.md` 算出 `ce70c485913987c0fe5d0d8c8b78bfe0c7c7ac56`，和 README 回填值相同。
- **Gherkin 沒變**：`## Gherkin 驗收劇本` 到 `## Gherkin 核准紀錄` 這段，在 ce70c48 與 164b275 逐字相同（diff 為空）。
- **SCN-001**（單一命令跑測試、零新增依賴、型別檢查涵蓋測試檔）：成立。
  - scratch 跑 `pnpm run test:unit` exit 0，`# tests 12 / # suites 4 / # pass 12 / # fail 0`。
  - `pnpm-lock.yaml` 在範圍內沒有變動，`package.json` 只多一行 script。`tsx` 是既有 devDependency（`^4.20.4`）。
  - 型別檢查對照組我自己重做了：在測試檔尾加 `const typeProbe: number = 'x'`，`pnpm run check` exit 2，報 `tests/utils.test.ts(61,7): error TS2322`。把 include 還原成只有 `src/**/*.ts` 後同一行 exit 0。所以確實是 include 讓 tsc 檢查到測試檔。
- **SCN-002**（失敗時非 0、印出測試名與差異）：成立，我自己重做了紅燈。
  - 把 `stableStringify([3, 1, 2])` 的期望改成 `'[1,2,3]'` 後 exit 1。
  - 輸出有 `not ok 2 - keeps array order and leaves scalars as JSON`、`not ok 1 - stableStringify`、`expected: '[1,2,3]'`、`actual: '[3,1,2]'`，以及 `# pass 11 / # fail 1`。和實作者的紀錄一致。
- **SCN-003**（CI 納入、既有腳本與打包產物不受影響）：成立。
  - `ci.yml` 的 static job（Node 22）在 `Verify dist CLI entrypoint` 之後加了 `Unit tests`。
  - check、build、`--help`、test:unit、`bash -n`、docs-check、test-pure-functions、test-smoke 全部 exit 0。
  - `dist/cli.mjs` 和 base build 是 byte-identical，強過實作者用的 `grep -c`。
- **期望值是否獨立於被測程式**：是。
  - stableStringify 與 inDateRange 的期望都是手寫字面值，邊界（前後各 1 秒、包含兩端、無法解析的時間）和 `src/core/utils.ts:342-469` 的實作是分開推導的，不是同義反覆。
  - parseTopKOption 與 parseDaysOption 的錯誤訊息是字面複製。這屬於證據持久力的範疇（訊息一改測試就要跟著改），不是假綠燈。
  - 「這 4 個函式沒有被 scripts 引用」我 grep 過 `scripts/` 確認屬實。
- **Proof of Test 對應**：SCN-001 到 SCN-003 每項都有證據，集合完全相等。

### 相關失敗面
- **萬用字元與引號**：`package.json` 用 `\"tests/**/*.test.ts\"`，交給 Node 自己展開，不靠 shell 的 globstar，所以 Linux 與 macOS 的 `/bin/sh` 行為一致。Windows 的 cmd.exe 會把雙引號交給 Node 的 argv 解析去掉，Node 內建 glob 接受 `/`，理論上可行，但沒有實機證據；CI 也只在 ubuntu 的 static job 跑。這是限制，不是缺失。
- **Node 版本**：用 nvm 實測 v18.18.2、v20.12.2、v20.19.2，都報 `Could not find '…/tests/**/*.test.ts'` 並 exit 1。也就是會大聲失敗，不會假綠燈。`AGENTS.md:123` 已註明要 Node 21 以上、不進 node18-smoke，和 engines `>=18` 的落差有文件交代。
- **沒有測試檔**：exit 0、`# tests 0`，見 N-1。
- **tsconfig include 的影響**：
  - `scripts/build.mjs` 的 esbuild 只從 `src/cli.ts` 和 `src/ui/app.ts` 進入，dist 是 byte-identical。
  - `files` 白名單不含 `tests/`，`npm pack` 清單和 base 相同（32 檔）。
  - `test-adapter-runtime.sh` 的 tsc 用明確檔案清單，不讀 include；實跑 exit 0。
  - `release.yml` 和 `release.sh` 的 `pnpm run check` 現在也會檢查 tests/。release.yml 跑 Node 22，測試檔型別無誤，不會擋發版。
- **node18-smoke 與其他 job**：只有 static job 有變。node18-smoke、test matrix、npm-install、release 這幾個 job 沒有 `test:unit` 也沒有 `check`，不受波及。`test-npm-install.sh` 我實跑 exit 0。
- **tsx 在 CI 一定有裝**：static job 用 `pnpm install`（沒加 `--prod`，也沒設 `NODE_ENV=production`），devDependencies 會裝上。
- **新增依賴**：沒有，`pnpm-lock.yaml` 沒變。

### 需求、架構、安全、品質
- **符合 TBD 定案**：TBD-1（tests/ 加進原 `tsconfig.json`，不另建 tsconfig.test.json）、TBD-2（新增獨立的 `tests/utils.test.ts`，既有 scripts 沒動）、TBD-3（掛在 static job，沒有新增 job）都照定案做。`src/` 沒有被改動，和 README「不可觸及」一致。
- **測試檔品質**：60 行，只用 `node:test` 與 `node:assert/strict`；五個拒絕值用迴圈產生案例，沒有過度設計；縮排與無分號的風格和 `src/` 一致。
- **文件順序**：`AGENTS.md` CI Parity 第 1 到 7 步（install → check → build → `--help` → test:unit → `bash -n` → docs-check），和 `ci.yml` static job 的實際順序逐一對得上。DoD 加了一項；`project.md` 完成定義改成「六項」，數目正確。依賴 gate 註明 `node:test` 不算新增，和 TBD 盤點一致。漏改的常青文件見 S-1，CHANGELOG 的依據見 S-2。
- **安全**：不涉及權限或資料面，不影響 runtime 產物。
- **公開 repo 檢查**：diff 裡沒有個人絕對路徑（`/home/`、`/Users/`），也沒有外部專案真名。commit 訊息沒有 AI 署名。

### 豁免、待確認與限制
- **流程文件格式**：TBD-1 到 TBD-3 都是「已解決」，附日期與使用者選項。Timeline 的新列沒有 `<`。`**狀態**: 審查中` 是合理的階段值。流程契約 2.8；README 還沒有 `## 現況`（可選），保存報告的提交可以依 review-evidence.md 在 `## 概述` 之後建立，並填 `**現行 review**`。實作計畫三步與檢查清單都已勾選，和證據一致。沒有 Gate 豁免。
- **紅燈的性質**：步驟 1 的「改動前沒有 script、exit 1」屬於環境性紅燈。真正驗目標行為的是 SCN-002 的斷言紅燈和型別檢查對照組，兩者都由我獨立重現。重構步驟為 no-op，理由已寫明。
- **限制**：
  - Windows 上的萬用字元行為沒有實測。
  - CI 只在 ubuntu 跑 test:unit。
  - 我沒有跑 core 群組以外的 E2E 全集。理由是 dist 和 base byte-identical、`src/` 沒有改動，所以其他腳本的前提都不受影響。
- **本次實跑清單**：在 HEAD 的 `git archive` 副本裡執行，副本的 node_modules 是 symlink，所有命令都加了 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME`。以下全部 exit 0：
  - `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run test:unit`
  - `bash -n install.sh`、`pnpm run release:docs-check`
  - `bash scripts/test-pure-functions.sh`、`bash scripts/test-smoke.sh`、`bash scripts/test-npm-install.sh`、`bash scripts/test-adapter-runtime.sh`
- **未動到的東西**：repo 工作目錄維持乾淨（`git status` 無變動），沒有碰 `~/.memoria`，沒有停任何程序。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。

補充：S-1 要改 `docs/HANDOVER.md`，S-2 的做法 A、B 要改 `implementation-plan.md`（或另加 `CHANGELOG.md`）。這些都是凍結內容，使用者選擇修正的話，要先告知會讓 PASS 失效，修完做增量覆審（以本報告為上一份）。只有 S-2 選做法 C（把更正記在 README `## 待確認事項`）、S-1 改到合併後或另一個分支處理時，PASS 才能沿用。
