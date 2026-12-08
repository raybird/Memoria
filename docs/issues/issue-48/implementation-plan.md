# Issue 48 實作計畫：小向量庫改精確掃描，test-vector-recall 去掉不穩定前提並補失敗診斷

## 前置分析與設計方案

### 1. 現況摘要（2026-12-08 實查）

- `skills/memoria-vector/vector-recall.mjs` 先查 `vector_top_k('memoria_vectors_idx', …)`，拋錯才退回 `ORDER BY vector_distance_cos(...) LIMIT ?` 精確掃描。近似索引的結果不穩定時不會拋錯，所以退回路徑接不到這種情況。
- `scripts/test-vector-recall.sh` 的 `build_full_index35` 最多重建 5 次，直到 helper 單次查詢回對列數。它用在兩處：issue-35 SCN-001／SCN-002（`vec35`，4 列）與補位案例（`vec35r`，10 列）。SCN-006 的 CLI／HTTP 比對也用同一個庫，沒有重驗。
- 大量 ingest 段落（`recall keeps answering while a large ingest writes`）以 `2>/dev/null | grep -q '"hits"'` 判定，失敗時只累加次數。
- 實測數據見 [README.md](./README.md#現況)。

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

1. 📝 **步驟 1：實測門檻與重現（首要驗證）**（支援 SCN-001、SCN-003）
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
2. 📝 **步驟 2：helper 依列數選擇查詢路徑**（SCN-001、SCN-003 責任）
   - 相依：步驟 1；TBD-1 定案。
   - 產出：`skills/memoria-vector/vector-recall.mjs`；`scripts/test-vector-recall.sh` 新增小庫穩定案例與大庫走近似索引的案例。
   - 完成判準：
     - 紅燈：新增的小庫穩定案例在改動前的 helper 上失敗；它是機率性的，以 12 次建庫的重現迴圈取得至少一次列數跳動。
     - 綠燈：改動後同一案例 12 次建庫全部回 4 列。
     - 大庫案例證明超過門檻時走近似索引，觀察方式依 TBD-1。
     - 索引查詢拋錯時退回精確掃描的既有案例仍通過。
3. 📝 **步驟 3：test-vector-recall 拿掉重建重試**（SCN-002 責任）
   - 相依：步驟 2。
   - 產出：`scripts/test-vector-recall.sh` 的 `build_full_index35` 改成建一次並斷言列數。
   - 完成判準：
     - issue-35 SCN-001、SCN-002、SCN-006 與補位案例都不靠重建通過。
     - 本機連續跑 `bash scripts/test-vector-recall.sh` 20 次，0 次失敗。
     - 在步驟 2 改動前的 helper 上，同一支腳本重現 (a) 或 (b) 型失敗，作為對照組。
4. 📝 **步驟 4：大量 ingest 段落的失敗診斷與根因**（SCN-004 責任）
   - 相依：無（可與步驟 2、3 並行；最終證據在步驟 2 之後取得）。
   - 產出：`scripts/test-vector-recall.sh` 大量 ingest 段落收集失敗呼叫的結束碼與 stderr；根因結論。
   - 完成判準：
     - 紅燈：讓 helper 在 ingest 期間故意失敗一次（例如暫時把 busy timeout 設成 0），測試輸出含該次的結束碼與 stderr；改動前的腳本只印失敗次數。
     - 根因二擇一：
       - 找到根因：寫出 CI 失敗樣本的 stderr 與根因，修正後補回歸。
       - 沒找到：issue 分支的 CI 讓 http-mcp job 至少跑 10 次，記下各次結果；仍未重現時，把現象與診斷方式記入 README 待確認事項與 CHANGELOG 的已知限制。
5. 📝 **步驟 5：常青文件**（支援全部）
   - 相依：步驟 2～4。
   - 產出：`skills/memoria-vector/README.md`、`docs/agents/architecture.md`、`CHANGELOG.md` `[Unreleased]`；`AGENTS.md` 有變才改。
   - 完成判準：
     - 文件寫明查詢路徑、門檻值與實測依據。
     - `pnpm run release:docs-check` 通過。
     - CI 全綠，http-mcp 不需重跑。

## 測試策略

| 驗收編號 | 測試層級與策略 |
| --- | --- |
| SCN-001 | `scripts/test-vector-recall.sh` helper 層案例（stub provider）；紅燈以改動前 helper 的重現迴圈取得 |
| SCN-002 | `scripts/test-vector-recall.sh` 既有 issue-35 案例拿掉重建；本機 20 次連跑與 CI 結果 |
| SCN-003 | `scripts/test-vector-recall.sh` 大庫案例，觀察方式依 TBD-1；既有退回路徑案例照跑 |
| SCN-004 | `scripts/test-vector-recall.sh` 大量 ingest 段落；以故意失敗的 helper 取得紅燈 |

全部步驟完成後跑 CI Parity 的 static 與 http-mcp 組；helper 不在 core，`dist/cli.mjs` 不受影響，但 `pnpm run check` 與 `pnpm run build` 照跑。
