# 審查報告
- 範圍：完整交付範圍
- Reviewed BASE SHA：77d7d60d451147f1e7015ff2195684d4f330f55a
- Reviewed HEAD SHA：33d9773211db98eac58bea9b0ac3b9de6d4c09b9
- Reviewed patch-id：e3968ed24f20d1dafabf6154a3f2d3cffdf74067
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，未參與本 issue 的實作
- 核准基線：77d7d60d451147f1e7015ff2195684d4f330f55a（`**核准 commit**` 為 `待提交`，依 acceptance.md「規格修訂的查核」以 `git log -1 --format=%H -G '^[[:space:]]*([-*+][[:space:]]+)?\*\*核准來源\*\*[[:space:]]*(:|：)' 33d9773… -- docs/issues/issue-49/README.md` 推導；與 BASE 相同，也就是 main／origin/main）

審查日期：2026-12-09。範圍核對：`git rev-parse` 確認 HEAD 為 33d9773、main 與 origin/main 都是 77d7d60；`git diff BASE..HEAD | git patch-id --stable` 得 e3968ed…，與協調者提供的一致；工作區乾淨。異動 5 個檔案：`scripts/release.sh`、`RELEASE.md`、`docs/HANDOVER.md`、`CHANGELOG.md`、`docs/issues/issue-49/README.md`。

## 問題與風險

- MUST FIX：無
- SHOULD FIX：無
- NICE TO HAVE `需決策`：`docs/issues/issue-49/README.md:35` 的風險說明寫「真正的證據是下一次發版不用人工介入就能跑完」，但 issue 沒有對應的觀察步驟（先例 issue-24 有步驟 2「實際發版觀察」並以等待外部驗收窗結案）。AC-1、AC-2 已核准且不含這一項，所以不構成缺口；只是 README 自己點名的證據目前沒有人追。待決問題：要不要追蹤下一次發版的 npm 輪詢次數？可選做法：(A) 不加，下一次發版時在 HANDOVER §2 出貨列順手記 `attempt N`（腳本輸出本來就印）；(B) 比照 issue-24 加步驟 3 並把狀態改成等待外部驗收窗，要重新核准規格，issue 要等下一次發版才結案；(C) 刪掉 README 那半句。reviewer 建議 (A)：Small／Low，harness 已直接驗證預設值與邊界，不值得為此延後結案。

## 已查核維度

### 驗收與證據

reviewer 照 issue-24 步驟 1 `<details>` 的 `bin/npm`、`bin/gh`、`run.sh` 重建 harness（`/tmp/claude-1000/s/987094039773/scratchpad/rev49-harness/`），只改作者聲明的兩處：`run.sh` 改跑 `verify_shipped 2.0.0 v2.0.0`，假 `npm` 的過時 `latest` 改成 `1.9.9`。parity 用本機 `dist/release/memoria-linux-x64-v2.0.0.tar.gz`。BASE 與 HEAD 各以 `git archive` 解出一份完整樹（補上本機 `dist/cli.mjs`），HEAD 另對 repo 工作區本身跑一次；沒有修改 repo 工作區，也沒有提交。每次執行都以 `env -u NPM_POLL_ATTEMPTS -u NPM_POLL_INTERVAL -u LIBSQL_URL -u MEMORIA_HOME -u NODE_OPTIONS` 開頭，`NPM_POLL_INTERVAL=0`，`NPM_POLL_ATTEMPTS` 只在覆寫情境設定。

| 情境 | BASE（30） | HEAD（90） |
|---|---|---|
| 第 60 次才查得到 | `✗ npm does not serve 2.0.0 after 0s.`、rc=1、呼叫 30 次（紅燈） | `✓ npm serves 2.0.0 (attempt 60)`、`── Released v2.0.0 ──`、rc=0、呼叫 60 次 |
| 一律 E404 | rc=1、呼叫 30 次 | rc=1、呼叫 90 次，訊息含 workflow 已發布、GitHub Release 與 parity 已通過、`the public tag v2.0.0 must NOT be reused`、`npm view @raybird.chen/memoria@2.0.0 version` |
| `NPM_POLL_ATTEMPTS=4`、一律 E404 | rc=1、呼叫 4 次 | rc=1、呼叫 4 次 |
| 第 1 次就查得到 | `attempt 1`、rc=0 | `attempt 1`、rc=0 |
| 第 31 次（舊上限下第一個誤報點） | rc=1、呼叫 30 次 | `attempt 31`、rc=0 |
| 第 90 次（新上限邊界） | － | `attempt 90`、rc=0 |
| 第 91 次（超過上限） | － | rc=1、呼叫 90 次 |
| 兩個變數都不設，`sleep` 換成只記錄參數的假命令，一律 E404 | `after 300s`、呼叫 30 次、sleep 30 次、參數都是 10 | `after 900s`、呼叫 90 次、sleep 90 次、參數都是 10 |

所有情境都先印 `Delivery parity check passed`。對 repo 工作區跑「第 60 次」的結果與 HEAD 樹相同（rc=0、60 次）。

- **AC-1**（README 步驟 1）：通過。作者記錄的紅燈與綠燈數字與 reviewer 重跑完全一致。最後一列直接證明預設值是 90 次 × 10 秒，逾時訊息寫 `after 900s`。作者是用計算推得 900 秒，reviewer 改以假 `sleep` 實際跑出訊息，兩者結論相同。逾時訊息與 issue-24 AC-2 相同：diff 沒有碰到 `die` 訊息那幾行（`scripts/release.sh:232-235`）。`bash -n scripts/release.sh` 通過。
- **AC-2**（README 步驟 2）：通過。AC-2 的 grep 在三個檔案命中 6 行，與作者列的一致：`scripts/release.sh:49`、`RELEASE.md:35`、`docs/HANDOVER.md:269` 都把 5 分鐘寫成舊上限並說明理由；`docs/HANDOVER.md:91` 是 v1.30.1 的出貨紀錄；`:103`（vector-ingest 300 秒）與 `:220`（3000 字）跟 npm 輪詢無關。reviewer 另外對整個 repo（排除 `docs/issues/`、`dist/`）grep `NPM_POLL`、`5 min`、`5 分鐘`、`300s`、`poll` 等字樣，其餘命中只有 `CHANGELOG.md:142`（vector ingest 鎖等待）、`CHANGELOG.md:284`（v1.30.1 的歷史條目）與 `docs/OPERATIONS.md:397`（ingest 鎖），都沒有把 5 分鐘寫成目前的 npm 輪詢上限。`pnpm run release:docs-check` 通過（`Release doc sync check passed for v2.0.0`）。
- 規格修訂：`git diff 77d7d60 33d9773 -- docs/issues/issue-49/README.md` 只動了步驟清單（打勾與證據）、Timeline 與檔尾欄位，`## 驗收條件` 與核准欄位都沒改，原核准有效。

### 文件內容與腳本的一致性

- `scripts/release.sh` 開頭守門清單寫「v2.0.0 took ~7m45s to appear (issue-49)」，常數註解寫「up to 15 minutes: the original 5 ran out on v2.0.0, which the registry served about 7m45s after the publish」，都與 `NPM_POLL_ATTEMPTS:-90` × `NPM_POLL_INTERVAL:-10` = 900 秒一致。7 分 45 秒與 README 概述的 14:02:50 → 14:10:35 相符。
- `RELEASE.md:35`「polled up to 15 min」，「The limit was 5 min until v2.0.0」用過去式，正確。
- `docs/HANDOVER.md:269`「最多 15 分鐘」，「原本上限 5 分鐘」寫的是舊值，正確。
- `CHANGELOG.md` `[Unreleased]` 寫「interval (10 seconds) and the `NPM_POLL_ATTEMPTS` / `NPM_POLL_INTERVAL` overrides are unchanged」，與 diff 一致（`NPM_POLL_INTERVAL` 那行沒改，兩個 `${…:-…}` 覆寫形式照舊）。
- project.md「常青文件更新責任」規定發版守門要同步 `RELEASE.md` 與 HANDOVER §8，兩處都已更新。

### 相關失敗面

| 輸入／狀態 | 預期 | 覆蓋 | 判定 |
|---|---|---|---|
| registry 落後 5～15 分鐘（v2.0.0 的情況） | rc 0，印出 `attempt N` | 第 31、60、90 次情境 | 通過 |
| registry 超過 15 分鐘才查得到，或一直查不到 | rc 1，訊息說明已發布、tag 不可重用、附確認命令 | 第 91 次與一律 E404 情境 | 通過 |
| 以環境變數覆寫次數 | 照覆寫值 | `=4` 呼叫 4 次；`=30` 等於回到舊行為（第 60 次時 rc 1、呼叫 30 次），需要時可當成回退方式 | 通過 |
| 覆寫值是空字串 | `:-` 退回預設 90 | `NPM_POLL_ATTEMPTS=` 時第 60 次 rc 0、呼叫 60 次 | 通過，行為與 issue-24 相同 |
| 逾時訊息的秒數 | 預設時寫 900s | 假 `sleep` 實跑出 `after 900s` | 通過 |
| 等候時間拉長的副作用 | 只延長維護者本機最後一步的等待；`release.sh` 不在 CI 或 workflow 裡跑，沒有作業逾時會被撞到 | 讀 `scripts/release.sh` 與 README「不做」 | 不受影響 |
| 覆寫值為 0 或非數字 | issue-24 review 的 N-2 已記錄，都是失敗關閉 | 本 diff 沒有動到 | 沿用 issue-24 的結論，不在本 issue 範圍 |

### 需求、架構、安全、品質

- 需求：只改 `NPM_POLL_ATTEMPTS` 預設值與文件，輪詢間隔、查詢方式、檢查順序、逾時訊息、覆寫機制與 `release.yml` 都沒動，符合 README「不做」清單。
- 架構：不適用，沒有碰 `src/`、模組邊界或 schema。
- 安全與權限：不適用，沒有新增指令、憑證或網路存取；npm 仍以 OIDC 發佈，這裡只是唯讀的 `npm view`。
- 品質（code-simplify 標準）：程式改動只有一個常數，沒有重複邏輯也沒有過度設計。同一段 v2.0.0 的歷史在腳本開頭清單、常數註解、RELEASE.md、HANDOVER、CHANGELOG 各寫一次，這是 AC-2 要求的，也跟 issue-24 留下的慣例一樣（每條守門在開頭清單與常數旁各記一次），不列建議。README 檔尾的 `**風險**: Low\` 換行寫法與 issue-24、45、47 相同。

### 豁免、待確認與限制

- 豁免：無。待確認事項 TBD-1 已解決。
- 限制（不是缺失，也不在範圍內）：「上限 15 分鐘」與 `after 900s` 是名目值，只算 `NPM_POLL_ATTEMPTS × NPM_POLL_INTERVAL`。實際耗時還要加上每次 `npm view` 的網路延遲，而且最後一次查不到後仍會多睡一個間隔（issue-24 review N-2 已記錄），所以全部逾時的實際耗時會比 15 分鐘稍長。README 已把逾時訊息列在「不做」，這次沒有改動這部分。
- harness 用的是本機 v2.0.0 tarball 與 `dist/cli.mjs`，假 `gh` 不會真的連到 GitHub，假 `npm` 也不會真的查 registry；真正的 registry 延遲只能等下一次發版觀察（見上面的 NICE TO HAVE）。
- GitNexus 沒有索引 bash，所以沒有跑 impact（與 issue-24 相同）；本 diff 沒有改任何函式。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
