# Issue 48 實作計畫：小向量庫改精確掃描，test-vector-recall 去掉不穩定前提並補失敗診斷

## 前置分析與設計方案

### 1. 現況摘要（2026-12-08 實查）

- `skills/memoria-vector/vector-recall.mjs` 先查 `vector_top_k('memoria_vectors_idx', …)`，拋錯才退回 `ORDER BY vector_distance_cos(...) LIMIT ?` 精確掃描。近似索引的結果不穩定時不會拋錯，所以退回路徑接不到這種情況。
- `scripts/test-vector-recall.sh` 的 `build_full_index35` 最多重建 5 次，直到 helper 單次查詢回對列數。它用在兩處：issue-35 SCN-001／SCN-002（`vec35`，4 列）與補位案例（`vec35r`，10 列）。SCN-006 的 CLI／HTTP 比對也用同一個庫，沒有重驗。
- 大量 ingest 段落（`recall keeps answering while a large ingest writes`）以 `2>/dev/null | grep -q '"hits"'` 判定，失敗時只累加次數。
- 實測數據見 [README.md](./README.md#調查結果)。

### 2. 設計方案

- **查詢路徑**：helper 查詢前先取 `memoria_vectors` 的列數。列數不超過門檻 `EXACT_SCAN_MAX_ROWS` 時直接精確掃描；超過時照舊走近似索引，拋錯時仍退回精確掃描。門檻是常數，值由步驟 1 決定，寫在 helper 並附實測依據。
- **輸出不變**：stdout 的 `{hits:[{name,kind,distance}]}` 形狀與排序規則不變，core 不需改動。是否加輸出欄位或測試覆寫，依 TBD-1 決定。
- **測試**：
  - 新增 helper 層的穩定性案例（SCN-001）。
  - `build_full_index35` 改成建一次並斷言列數，不再重試（SCN-002）。
  - 大量 ingest 段落把每次失敗的結束碼與 stderr 收進暫存檔，失敗時印出（SCN-004）。
- **ingest 期間失敗的根因**：先有診斷輸出，再在 CI 重複執行取得失敗樣本。找到根因就修並補回歸；在約定次數內沒有重現，就保留診斷輸出，把現象記為已知限制。
- **與大量 ingest 段落的互動**：ingest 期間向量庫從 3 列長到 1503 列；門檻高於 1503 時，這段查詢全程走精確掃描。這段原本測的是寫入鎖的空檔，與查詢路徑無關，不受影響；步驟 4 的證據要記下實際走的路徑。

## 風險與首要驗證

引用 [README.md](./README.md#風險與首要驗證)：風險 Medium，最大風險是門檻設錯；首要驗證是步驟 1 的延遲實測與重現實驗，排在所有實作之前。

## 實作步驟

> SCN-001～SCN-004 已於 2026-12-08 核准（見 [README.md](./README.md#gherkin-核准紀錄)）；TBD-1 在步驟 2 前定案。

1. ✅ **步驟 1：實測門檻與重現（首要驗證）**（支援 SCN-001、SCN-003）
   - 相依：無。
   - 產出：本步驟的證據段，含各列數的延遲表、選定門檻與理由；探測腳本放 `docs/issues/issue-48/probe/`。
   - 內容：
     - 384 維向量下，1k／5k／10k／20k／50k 列各自比較精確掃描與近似索引的平均延遲，各至少 20 次查詢。
     - 以真實模型（`MEMORIA_EMBED_PROVIDER` 預設 local）在小庫重跑不穩定重現。
     - 以 stub 向量確認：照 issue-35 的資料形狀，精確掃描 12 次建庫、每次 10 次查詢都回 4 列。
   - 完成判準：
     - 延遲表涵蓋上列 5 種列數，門檻值與「該列數下精確掃描的延遲仍遠低於 helper 4 秒預算」的依據一起記下。
     - 真實模型的重現結果，不論穩不穩定，都照實記下。
     - stub 精確掃描 120 次查詢全部回 4 列。
   - 完成證據（2026-12-08，Node 22.20.0，本機）：
     - **延遲**：[probe/latency.mjs](./probe/latency.mjs)。384 維隨機單位向量、schema 與 `vector-ingest.mjs` 相同，每種列數 30 次查詢，k = 15：

       | 列數 | 近似索引 平均／p95（毫秒） | 精確掃描 平均／p95（毫秒） | 近似索引前 15 名與精確結果重合率 |
       | --- | --- | --- | --- |
       | 1,000 | 9.1／10.6 | 1.4／1.5 | 1.000 |
       | 5,000 | 10.3／12.1 | 5.9／6.3 | 0.993 |
       | 10,000 | 10.7／12.7 | 11.9／12.9 | 0.933 |
       | 20,000 | 11.2／12.0 | 23.1／25.1 | 0.664 |
       | 50,000 | 10.6／11.6 | 58.5／78.4 | 0.564 |

       近似索引約 10 毫秒、不隨列數變化；精確掃描隨列數線性成長，兩者在約 10,000 列交叉。5 萬列時精確掃描 p95 也只有 78 毫秒，離 helper 的 4 秒預算很遠。隨機向量是近似索引的最壞情況，重合率只作參考；真實 4758 列語料的重合率是 1.000（[README.md](./README.md#調查結果)）。
     - **門檻**：`EXACT_SCAN_MAX_ROWS = 10000`。取延遲交叉點：門檻以下精確掃描不比近似索引慢，結果又是確定的；門檻以上近似索引的延遲優勢才開始擴大。門檻設在 10,000 時，精確掃描最慢約 13 毫秒（p95）。
     - **小庫重現**：[probe/small-store.mjs](./probe/small-store.mjs)，issue-35 的資料形狀，每次建庫查 10 次：
       - stub：24 次建庫中有 6 次近似索引的列數跳動（例如 `2444244242`、`2224422424`），精確掃描 240 次查詢全部回 4 列。
       - 真實模型（`multilingual-e5-small`）：12 次建庫中有 2 次跳動（`4224442242`、`4244222222`），精確掃描 120 次查詢全部回 4 列。所以不穩定不只出現在 stub 向量上，真實使用者的小庫也會隨機漏掉整則筆記。
2. ✅ **步驟 2：helper 依列數選擇查詢路徑**（SCN-001、SCN-003 責任）
   - 相依：步驟 1；TBD-1 定案。
   - 產出：`skills/memoria-vector/vector-recall.mjs`；`scripts/test-vector-recall.sh` 新增小庫穩定案例與大庫走近似索引的案例。
   - 完成判準：
     - 紅燈：新增的小庫穩定案例在改動前的 helper 上失敗；它是機率性的，以 12 次建庫的重現迴圈取得至少一次列數跳動。
     - 綠燈：改動後同一案例 12 次建庫全部回 4 列。
     - 大庫案例證明超過門檻時走近似索引，觀察方式依 TBD-1。
     - 索引查詢拋錯時退回精確掃描的既有案例仍通過。
   - 完成證據（2026-12-08）：
     - 實作：`vector-recall.mjs` 先取 `memoria_vectors` 的列數，不超過 `MEMORIA_VECTOR_EXACT_MAX_ROWS`（預設 10000，不是非負整數時用預設值）就精確掃描，超過才查 `vector_top_k`，拋錯時退回精確掃描；stdout 多 `search`。原本沒有「索引拋錯就退回」的測試，這次在 SCN-003 段落補上（DROP INDEX 後門檻設 0，回 `search: "exact"` 與 4 列）。
     - 測試：`test-vector-recall.sh` 新增 `issue-48 SCN-001` 與 `issue-48 SCN-003` 兩段，約 15 秒。SCN-003 以門檻 3／4／`abc`／`-1` 驗證超過門檻走 `index`、等於門檻與無效值走 `exact`，並斷言命中是庫內的列、依距離排序。
     - 紅燈：改動前的 helper 會先因缺 `search` 欄位失敗，看不出不穩定，所以另把 `search` 斷言拿掉再跑：3 輪都在第 4 或第 5 次建庫失敗，`hits differ from the first query: [session:note-x2 decision:noteev-x2] vs [session:note-x2 session:note-x1 decision:noteev-x2 decision:noteev-x1]`（整則 note-x1 不見）。
     - 綠燈：改動後兩段連跑 3 輪都通過。
     - mutation：把 `stored > exactScanMaxRows` 改成 `>=`，SCN-003 報 `MEMORIA_VECTOR_EXACT_MAX_ROWS=4: search should be exact, got index`。
3. ✅ **步驟 3：test-vector-recall 拿掉重建重試**（SCN-002 責任）
   - 相依：步驟 2。
   - 產出：`scripts/test-vector-recall.sh` 的 `build_full_index35` 改成建一次並斷言列數。
   - 完成判準：
     - issue-35 SCN-001、SCN-002、SCN-006 與補位案例都不靠重建通過。
     - 本機連續跑 `bash scripts/test-vector-recall.sh` 20 次，0 次失敗。
     - 在步驟 2 改動前的 helper 上，同一支腳本重現 (a) 或 (b) 型失敗，作為對照組。
   - 完成證據（2026-12-08）：
     - `build_full_index35` 改成建一次，前提不符就失敗，不再重試。
     - 對照組：helper 換回改動前的版本，腳本去掉 issue-48 的兩段（它們會先因缺 `search` 失敗），第 1 輪就重現 (a) 型：前提檢查時 helper 回 4 列，接著 CLI 查詢得到 `SCN-002 兩則筆記（4 列語意命中）時 vector_hits 應為 2，實際 1`。這正是舊做法「前提通過、後續仍失敗」的情況。
     - 綠燈：本機連跑完整的 `bash scripts/test-vector-recall.sh` 20 次，20 次通過，每次約 40 秒。
     - 其他用 stub 向量的腳本：`test-setup-onboarding`、`test-bootstrap`、`test-repo-promotion` 通過；`pnpm run check`、`pnpm run release:docs-check`、`bash -n install.sh` 通過。
4. ✅ **步驟 4：大量 ingest 段落的失敗診斷與根因**（SCN-004、SCN-005 責任）
   - 相依：無（可與步驟 2、3 並行；最終證據在步驟 2 之後取得）。
   - 產出：`scripts/test-vector-recall.sh` 大量 ingest 段落收集失敗呼叫的結束碼與 stderr；根因結論。
   - 完成判準：
     - 紅燈：讓 helper 在 ingest 期間故意失敗一次（例如暫時把 busy timeout 設成 0），測試輸出含該次的結束碼與 stderr；改動前的腳本只印失敗次數。
     - 根因二擇一：
       - 找到根因：寫出 CI 失敗樣本的 stderr 與根因，修正後補回歸。
       - 沒找到：issue 分支的 CI 讓 http-mcp job 至少跑 10 次，記下各次結果；仍未重現時，把現象與診斷方式記入 README 待確認事項與 CHANGELOG 的已知限制。
   - 進度（2026-12-08）：
     - 診斷輸出：每次失敗記下結束碼、stderr 與 stdout，失敗時印出前 60 行；成功時印出各查詢路徑的次數。
     - 紅燈／綠燈：把 helper 的 busy timeout 暫時改成 0 讓它在 ingest 期間失敗。改動前的腳本只印 `✗ 31 of 116 recalls failed during a large ingest`；改動後列出 `recall 4: exit 1` 與 stderr 的 `LibsqlError: SQLITE_BUSY: database is locked`。還原後通過。
     - 查詢路徑：ingest 期間庫的列數在 3～1503 之間，都在門檻內，所以全程走精確掃描（`search: exact=112`）。
     - 本機：上述 20 次完整連跑中，這段累計約 2,280 次 recall，0 次失敗，沒有重現 (c)。
     - CI（草稿 PR #3，run 48009009410，head 8d01b0b）：http-mcp job 跑 10 次，第 6 次（job 147288827036）重現 (c)：`✗ 1 of 198 recalls failed during a large ingest`，stderr 是 `LibsqlError: SQLITE_BUSY: database is locked`，出在 helper 第一個讀 schema 的語句（`vector-recall.mjs:58`，prepare 時）。其餘 9 次通過，每次 160～235 次 recall。第 1 次的其他 9 個 job 全綠。
   - 根因（2026-12-08）：
     - 向量庫用 rollback journal，ingest 逐列 commit，每次 commit 時 reader 被擋。fsync 慢時 commit 佔掉大部分時間，helper 的 busy handler 退避醒來時多半撞上下一次 commit，等滿 1.5 秒就放棄。
     - 本機重現：測試庫放在 tmpfs 上（`/tmp`）時 fsync 幾乎不花時間，所以前面 20 次連跑都沒重現。改放 ext4 後 3 輪有 2 輪重現，錯誤相同。
     - 本機量化：背景持續寫磁碟並 fsync，造成 IO 壓力，跑測試段落的探測版本（記錄每次呼叫耗時），各 5 輪：
       - 原本：1041 次失敗 466 次，大多在 1.55～1.9 秒結束（1.5 秒 busy timeout 加約 80 毫秒啟動），也就是等滿上限才放棄。另有少數不到 1 秒就失敗。
       - helper 在同樣 1.5 秒期限內每 1 毫秒重試：2941 次失敗 45 次。
       - ingest 把向量庫切成 WAL：9872 次 0 失敗。
     - 使用者選 WAL（TBD-2），新增 SCN-005。
   - 修正與證據（SCN-005，2026-12-08）：
     - 實作：`vector-ingest.mjs` 開庫後，`file:` 的庫先執行 `PRAGMA journal_mode=WAL`，遠端不動；模式會持久保存，既有的庫在下一次 ingest 切換。仍逐列 commit。
     - 測試：`test-vector-recall.sh` 新增 `issue-48 SCN-005`：
       - ingest 後 `journal_mode` 是 `wal`。
       - 另一個程序以 `BEGIN EXCLUSIVE` 持有交易 3 秒（超過 helper 的 1.5 秒），recall 照常回應，並斷言回應時交易仍未結束。
       - 把庫改回 `delete` 後，跑一次沒有新列的 ingest，又切回 `wal`。
     - 紅燈：改動前，模式斷言報 `ingest should leave a file: store in WAL, got delete`；拿掉模式斷言後，recall 在交易期間失敗並印出 `LibsqlError`。
     - 綠燈：recall 在 3 秒交易期間 76 毫秒回應。在同樣的 IO 壓力下，用真正的大量 ingest 段落跑 5 輪，1204 次呼叫 0 失敗（同條件下原本 1041 次失敗 466 次）。
     - 原本的 `recall waits out the exclusive lock of a commit` 在 WAL 下不必等待，說明改成「commit 持有鎖時 recall 照常回應」；斷言不變。
     - 回歸：本機連跑完整的 `bash scripts/test-vector-recall.sh` 10 次，10 次通過；`test-setup-onboarding`（setup 建空庫，之後再 ingest）、`test-bootstrap`、`test-repo-promotion`、`test-npm-install` 通過。
     - CI（草稿 PR #3，run 48029401630，head 8ebf411）：http-mcp job 跑 10 次，10 次通過。大量 ingest 段落每次 143～376 次 recall，共 1,945 次，0 失敗；修正前的 head 8d01b0b 跑 10 次有 1 次失敗。第 1 次的其他 9 個 job 全綠。
   - review-e5ac894 修正（2026-12-08，TBD-3）：
     - S-1：`recall waits out the exclusive lock of a commit` 原本在已是 WAL 的庫上跑，守不住 helper 的 busy timeout。現在先以 `journal_mode48` 把庫切回 `delete` 再持有鎖。mutation：把 helper 的 busy timeout 改成 0，這段報 `recall failed behind a commit's lock`；還原後通過。
     - SCN-005 段落改成自己先把庫切回 `delete`，再跑一次 ingest 並斷言 `embedded=0`、之後模式為 `wal`，不依賴前一段留下的狀態。
     - 完整腳本通過，SCN-005 在 3 秒寫入交易期間 71 毫秒回應。
     - CI（head af3f71d，run 48061442436）全綠。
   - review-af3f71d 修正（2026-12-08，TBD-4）：N-5 `docs/OPERATIONS.md`、`vector-recall.mjs` 與測試的註解不再把遠端庫說成 rollback journal，改成遠端庫的 journal 模式由伺服器決定、busy timeout 只對本機庫有效；N-6 把 8ebf411 的 CI 證據移回 SCN-005 修正段。只改註解與文件。
5. ✅ **步驟 5：常青文件**（支援全部）
   - 相依：步驟 2～4。
   - 產出：`skills/memoria-vector/README.md`、`docs/agents/architecture.md`、`CHANGELOG.md` `[Unreleased]`；`AGENTS.md` 有變才改。
   - 完成判準：
     - 文件寫明查詢路徑、門檻值與實測依據。
     - `pnpm run release:docs-check` 通過。
     - CI 全綠，http-mcp 不需重跑。
   - 進度（2026-12-08）：`skills/memoria-vector/README.md` 的 ingest 列補 WAL 與備份方式（SCN-005）；同檔補查詢路徑、`search` 欄位與 `MEMORIA_VECTOR_EXACT_MAX_ROWS`（附實測依據）；`docs/agents/architecture.md` 的 `core/recall-vector.ts` 條目補 helper 的查詢路徑與測試寫法；`CHANGELOG.md` `[Unreleased]` 加 Changed 一行。`AGENTS.md` 對 `test-vector-recall.sh` 的描述仍正確，不改。review-e5ac894 修正（TBD-3）：`docs/OPERATIONS.md` 的 ingest 段落改成 WAL 的說明並補備份方式（S-2）；helper README 寫明沒有可嵌入的 entity 時不切換（N-2）、遠端也套用門檻與其代價（N-3）；`vector-recall.mjs`、`vector-ingest.mjs` 的註解更新（N-1）；README 風險欄與本計畫測試策略表補 SCN-005（N-4）。`pnpm run release:docs-check` 通過。CI run 48029401630 全綠，第 1 次 http-mcp 就通過，沒有重跑；之後的 9 次是步驟 4 刻意的重複執行。

## 測試策略

| 驗收編號 | 測試層級與策略 |
| --- | --- |
| SCN-001 | `scripts/test-vector-recall.sh` helper 層案例（stub provider）；紅燈以改動前 helper 的重現迴圈取得 |
| SCN-002 | `scripts/test-vector-recall.sh` 既有 issue-35 案例拿掉重建；本機 20 次連跑與 CI 結果 |
| SCN-003 | `scripts/test-vector-recall.sh` 大庫案例，觀察方式依 TBD-1；既有退回路徑案例照跑 |
| SCN-004 | `scripts/test-vector-recall.sh` 大量 ingest 段落；以故意失敗的 helper 取得紅燈 |
| SCN-005 | `scripts/test-vector-recall.sh` issue-48 SCN-005 段落：rollback 庫經一次沒有新列的 ingest 轉為 WAL，3 秒寫入交易期間 recall 照常回應；IO 壓力下以大量 ingest 段落比較修正前後；CI http-mcp 重複 10 次 |

全部步驟完成後跑 CI Parity 的 static 與 http-mcp 組；helper 不在 core，`dist/cli.mjs` 不受影響，但 `pnpm run check` 與 `pnpm run build` 照跑。
