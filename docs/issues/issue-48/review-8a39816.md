# 審查報告
- 範圍：完整交付範圍，以增量覆審完成（本輪只查核增量 `af3f71d..8a39816`；TARGET main，分支 issue-48-vector-exact-scan）
- Reviewed BASE SHA：49e62d9b626e78540cdbb148843154d9c88fa18d
- Reviewed HEAD SHA：8a39816ac648cf3ec3dc45795a0b3037b9bbcb9d
- Reviewed patch-id：7065a006ab011af40b3d8535e2882a7105e6027b（`git diff 49e62d9..8a39816 | git patch-id --stable`）；增量 `git diff af3f71d..8a39816` 的 patch-id 為 fd2466a9d55266cfe30e1f2ca2de206c70803efc，僅供對照
- 獨立 reviewer：Claude subagent（general-purpose），不是實作者，也沒有參與前幾份報告
- 增量覆審：上一份報告 [review-af3f71d.md](./review-af3f71d.md)（PASS，BASE 49e62d9..HEAD af3f71d，完整範圍）；增量範圍 `af3f71d..8a39816`（8f9b775 保存上一份報告，8a39816 修正）。這次增量只處理上一份 PASS 的建議，使用者選擇 N-5、N-6 兩項都修（README TBD-4），依流程契約 2.8 查核
  - 條件 1：af3f71d 是 8a39816 的祖先，中間沒有 merge 提交，沒有改寫歷史。`verify-artifact.py --reviewed af3f71d --head 8f9b775 --artifact docs/issues/issue-48/review-af3f71d.md` 判定 8f9b775 只有記帳變更（新增報告、Timeline、現況、現行 review）
  - 條件 2：`git fetch origin main` 之後，origin/main 仍是 49e62d9，與 8a39816 的 merge-base 也是 49e62d9
  - 條件 3：協調者已交付上一份報告與增量範圍
  - Reviewed BASE 依 review-evidence.md「增量覆審」記原 BASE 49e62d9，patch-id 也依 `49e62d9..8a39816` 計算，因此本報告可以當完整範圍的證據。只記 af3f71d 當 BASE 的話，依同節規定會被歸為局部審查

## 問題與風險

### MUST FIX
無

### SHOULD FIX
無

### NICE TO HAVE
無

## 已查核維度

### 上一份報告建議的修正確認

| 建議 | 修正位置 | 查核 | 結論 |
|---|---|---|---|
| N-5 `docs/OPERATIONS.md` | `docs/OPERATIONS.md:387-389` | 原本的「a store still in rollback-journal mode (a remote one)」改成「A remote store's journal mode is set by its server, and the recall's 1.5s busy timeout applies only to a local store」。對照 `@libsql/client` 0.17.4（`skills/memoria-vector/node_modules/@libsql/client/lib-esm/node.js`）：`ws:`／`wss:` 交給 `ws.js`，`http:`／`https:` 交給 `http.js`。`libsql:` 由 `@libsql/core/lib-esm/config.js` 依 `preferHttp` 轉成 `https`／`http`。只有 `file:` 會進 `sqlite3.js`，也只有這裡把 `config.timeout` 傳給 `Database`（`sqlite3.js:49`）。`http.js:29` 與 `ws.js:43` 建 client 時都不帶 timeout。所以「busy timeout 只對本機庫有效」與程式相符 | 已修好 |
| N-5 `vector-recall.mjs` | `skills/memoria-vector/vector-recall.mjs:19-23` | 改成「還沒被任何 ingest 切成 WAL 的本機庫仍用 rollback journal」，句末補上「Remote clients ignore it: a remote store's journal mode and locking are up to its server」。與上列 client 行為相符，與 `vector-ingest.mjs:64-65`（只對 `file:` 執行 pragma）、`:93`（「a remote store, which keeps its own journal mode」）一致。上一份報告指出的前後矛盾已經消除。`git diff af3f71d..8a39816 -- skills scripts` 中，扣掉註解行後沒有任何變動 | 已修好 |
| N-5 測試註解 | `scripts/test-vector-recall.sh:255-257` | 拿掉「a remote store」，改成只說還沒被切換的本機庫依賴 recall 的 busy timeout。這與該段實際做的事一致：先 `journal_mode48 "$VECDB" delete`，再對 `file:$VECDB` 持鎖 | 已修好 |
| N-5 全範圍殘留 | `git diff 49e62d9..8a39816`（排除 review 報告）新增行中所有含 remote／遠端／rollback／busy 的行 | 剩下的說法分兩類：<br>• 本機庫過去或現在用 rollback journal：CHANGELOG、OPERATIONS、architecture.md、README 概述與 TBD-2、計畫的根因段、測試的 SCN-005 註解<br>• 「遠端不動」或「keeps its own journal mode」：README 不做、TBD-2、計畫實作行、`vector-ingest.mjs`<br>沒有任何一處把遠端庫說成 rollback journal，也沒有說遠端靠 busy timeout | 無殘留 |
| N-6 計畫 CI 證據位置 | `docs/issues/issue-48/implementation-plan.md:116-123` | 8ebf411 的 CI 行（run 48029401630）逐字移回「修正與證據（SCN-005）」區塊，位在「回歸」之後，縮排與同區塊的項目相同。`gh run view 48029401630` 回 head 8ebf4110…、success。「review-e5ac894 修正」區塊另加一行「CI（head af3f71d，run 48061442436）全綠」，`gh run view 48061442436` 回 head af3f71d…、completed/success，相符。新增的「review-af3f71d 修正（TBD-4）」區塊描述的 N-5、N-6 處理方式與實際 diff 一致，「只改註解與文件」也屬實 | 已修好 |

### 增量內每個變動檔案

| 檔案 | 結論 |
|---|---|
| `docs/OPERATIONS.md` | 見 N-5，說法正確。另有兩點不列問題：<br>• 「Rows are still committed one at a time.」原本的理由（rollback 庫不會被一次大寫入整段鎖住）隨 N-5 刪掉，現在單獨成句。這句仍屬實，逐列 commit 對遠端庫的意義寫在 `vector-ingest.mjs:91-93`<br>• `:388` 一行 130 字元，比相鄰行長，Markdown 呈現不受影響 |
| `skills/memoria-vector/vector-recall.mjs` | 只改註解，`BUSY_TIMEOUT_MS` 與所有程式行和 af3f71d 逐字相同。`node --check` 通過 |
| `scripts/test-vector-recall.sh` | 只改註解，斷言與步驟不變。`bash -n` 通過 |
| `docs/issues/issue-48/implementation-plan.md` | 見 N-6 |
| `docs/issues/issue-48/README.md` | 8f9b775 是記帳提交（verify-artifact OK）：`**現行 review**` 改指 review-af3f71d.md；現況 CI 列改成 af3f71d 的 run 48061442436（已用 gh 核對）；Timeline 加 review-af3f71d 一列。8a39816 新增 TBD-4（狀態「已解決」，記了使用者的選擇與處理方式，影響欄「不改驗收；修正後增量覆審」）和 Timeline 一列，與計畫的 TBD-4 區塊一致。README 沒有 `**狀態**` 欄位的變動，dev-cycle 與懸置掃描讀到的欄位沒有寫錯 |
| `docs/issues/issue-48/review-af3f71d.md` | 新增上一份報告，內容與 af3f71d 時的審查一致，沒有改動 |

### 上一份報告結論的沿用判斷

- 增量裡沒有任何程式行或測試步驟變動，只改了註解與文件，所以 SCN-001～SCN-005、相關失敗面、需求、架構、安全的結論都不受影響，全部沿用。
- 受影響的測試在新 HEAD 重跑（見下節），結果與上一份報告相同。

### reviewer 實跑（2026-12-08，本機 Node 22.20.0）

- `bash -n scripts/test-vector-recall.sh`：通過。
- `node --check skills/memoria-vector/vector-recall.mjs`：通過。
- `pnpm run release:docs-check`：通過（v1.41.2）。
- `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u NODE_OPTIONS bash scripts/test-vector-recall.sh`：exit 0（約 40 秒）。
  - `recall waits out the exclusive lock of a commit` → `recall answered after the lock was released`
  - SCN-005 → `a rollback-journal store switches to WAL on an ingest with nothing new; recall answered in 69 ms during a 3 s write transaction`
  - 大量 ingest 段落：118 次 recall，0 次失敗（search: exact=118）
- `verify-artifact.py --reviewed af3f71d --head 8a39816`：INVALID（變更了 `docs/OPERATIONS.md`），符合預期，所以需要本輪覆審。

### 限制（本輪新增）

- 8a39816 的 CI run 48062480083 在本報告撰寫時仍是 in_progress，尚未取得結果。增量只改註解與文件，本機已重跑 `test-vector-recall.sh`；合併前仍應確認這個 run 全綠。

其餘沿用 review-af3f71d.md。

## 流程判定

PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
