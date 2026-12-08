# Issue 48 - 語意召回在小向量庫回傳確定的結果，修正 test-vector-recall 在 CI 偶發失敗

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

`scripts/test-vector-recall.sh` 在 CI 的 E2E (http-mcp) 偶發失敗，重跑就過。issue-46 期間近 4 次 run 有 3 次失敗，全靠 `gh run rerun --failed` 收場（issue-46 Task 3.1、3.6，review-17a399f S-3，review-1774a88 S-4）。失敗與 SQLite 驅動無關（issue-46 已驗證），分成兩種根因：

1. **近似索引結果不穩定**：語意召回 helper（`skills/memoria-vector/vector-recall.mjs`）用 libSQL 的 DiskANN 近似索引（`vector_top_k`）查詢，只有查詢拋錯時才退回精確掃描。小向量庫上，同一個庫重複查詢的回傳列數會跳動，測試前提與 `vector_hits` 斷言因此隨機失敗。
2. **大量 ingest 期間 recall 沒有回應**：`✗ 2 of 224/274 recalls failed during a large ingest`。測試原本把 helper 的 stderr 丟掉，看不到原因。補上診斷輸出後查明（TBD-2）：向量庫用 rollback journal，ingest 逐列 commit，fsync 慢時寫入鎖佔掉大部分時間，helper 等鎖超過 1.5 秒而得到 `SQLITE_BUSY`。

2026-12-08 使用者決定：小向量庫改用精確掃描、大向量庫仍走近似索引，門檻依實測決定；ingest 期間的失敗納入本 issue，先抓出原因，找到就修，找不到就保留診斷輸出並記為已知限制。根因查明後，使用者選擇讓 ingest 把本機向量庫切成 WAL（TBD-2）。

不做：
- 不改向量庫 schema 與 core 對 helper 輸出的解析（`src/core/recall-vector.ts`）。ingest 只多一個 journal 模式切換，仍逐列 commit；遠端向量庫不動。
- 不改 RRF 融合、`vector_hits` 的計算方式與 recall 的 envelope。
- 不改 embedding 模型或 stub provider。

## 調查結果

2026-12-08 實查：

- **失敗型態（CI）**：
  - (a) issue-35 SCN-002：`vector_hits` 數字不符。
  - (b) issue-35 SCN-006：`CLI 與 HTTP 的 meta 不同：[1,true,2,true]`。CLI 與 HTTP 各查一次，兩次結果不同。
  - (c) `N of M recalls failed during a large ingest`。
- **(a)(b) 可在本機重現**：照 issue-35 的資料形狀（2 則筆記共 4 列，stub provider），重建 12 次、每次查 10 次 `okapi grassland census`（top_k 15）。12 次中有 2 次，同一個庫的回傳列數在 2 與 4 之間跳動（`2442424224`、`2244424242`），其餘 10 次穩定回 4 列。換成 4 列各不相同的文字，6 次建庫都穩定。所以不穩定與向量分布有關，不是每個小庫都會發生。
- **測試目前的繞法**：`build_full_index35` 最多重建 5 次，直到 helper 單次查詢回對列數；但後續 CLI 與 HTTP 的查詢不會重驗，前提通過後仍可能失敗。
- **真實語料**：複製本機 4758 列向量庫，抽 20 個查詢比較：
  - 精確掃描平均 7.0 毫秒，近似索引平均 7.4 毫秒。
  - 近似索引前 15 名與精確結果的重合率是 1.000。
  - 真實 e5 向量在小庫會不會不穩定，還沒驗證（實作計畫步驟 1）。
- **(c) 本機未重現**：照測試的做法（1500 列 ingest 期間持續查詢）跑 3 輪約 350 次 recall，0 次失敗，stderr 也是空的。helper 的 busy timeout 是 1500 毫秒（`vector-recall.mjs`），core 給整支 helper 4 秒。

## 現況

**現行 review**: review-8a39816.md

| 外部狀態 | 查證命令 | 上次結果 | 查證日期 |
|---|---|---|---|
| 草稿 PR #3 的 CI（只用來跑 CI，不從 PR 合併） | `gh run list --branch issue-48-vector-exact-scan -L 1 --json headSha,conclusion` | head 8a39816，run 48062480083 全綠（8ebf411 的 run 48029401630 另讓 http-mcp 重複 10 次，全部通過） | 2026-12-08 |

## 涉及檔案

### 語意召回 helper
- `skills/memoria-vector/vector-recall.mjs`：查詢路徑，依列數選擇精確掃描或近似索引。
- `skills/memoria-vector/vector-ingest.mjs`：本機向量庫切成 WAL。
- `skills/memoria-vector/README.md`：說明查詢路徑與門檻。

### 測試
- `scripts/test-vector-recall.sh`：
  - 新增小庫結果穩定的案例。
  - 拿掉 `build_full_index35` 的重建重試。
  - 大量 ingest 段落在失敗時印出 helper 的結束碼與 stderr。

### 文件
- `docs/agents/architecture.md`：`core/recall-vector.ts` 或 recall 段落補 helper 的查詢路徑。
- `CHANGELOG.md`：`[Unreleased]`。
- `AGENTS.md`：`test-vector-recall.sh` 的說明，有變才改。

## Gherkin 驗收劇本

```gherkin
Feature: 語意召回在小向量庫回傳確定的結果，CI 失敗時看得到原因

  @SCN-001
  Scenario: 小向量庫的語意查詢每次都回傳全部相符的列
    Given 向量庫的列數不超過精確搜尋門檻
    And 庫裡有 4 列與查詢相關，含會讓近似索引不穩定的分布（issue-35 的資料形狀）
    When 重建向量庫 12 次，每次以同一查詢呼叫 helper 10 次（top_k 15）
    Then 每次都回傳同樣的 4 列，順序相同

  @SCN-002
  Scenario: recall --mode vector 的 vector_hits 不靠重建向量庫就穩定，CLI 與 HTTP 一致
    Given issue-35 的 vec35 資料（2 則筆記、4 列向量），向量庫只建一次
    When 分別以 CLI 與 POST /v1/recall 查詢 "okapi grassland census"
    Then 兩者的 vector_hits 都是 2，meta 相同
    And test-vector-recall.sh 不再以重建向量庫來滿足這個前提

  @SCN-003
  Scenario: 超過門檻的大向量庫仍走近似索引
    Given 向量庫的列數超過精確搜尋門檻
    When 以 helper 查詢
    Then 查詢走近似索引，回傳的列與改動前相同
    And 近似索引不存在或查詢拋錯時，照舊退回精確掃描並回傳結果

  @SCN-004
  Scenario: 大量 ingest 期間 recall 失敗時，測試輸出每次失敗的原因
    Given 1500 列 ingest 進行中，helper 持續查詢
    When 有一次 helper 呼叫沒有回傳 hits
    Then 測試的失敗訊息除了失敗次數，還列出每次失敗的結束碼與 stderr

  @SCN-005
  Scenario: ingest 寫入期間 recall 不因寫入鎖失敗
    Given 本機向量庫（file: 開頭的 LIBSQL_URL）經過一次 ingest
    When 另一個程序持有寫入交易，時間超過 helper 的等鎖上限
    Then helper 照常回傳結果，不等寫入交易結束
    And 舊版留下的 rollback journal 向量庫，下一次 ingest 後也一樣（即使沒有新列要寫）
```

## Gherkin 核准紀錄
- **核准 commit**: 8ebf411
- **核准來源**: 2026-12-08 使用者回覆「全部核准並提交到 main（建議）」（SCN-001～SCN-004）
- **核准來源**: 2026-12-08 使用者對 TBD-2 回覆「向量庫改 WAL（建議）」，該選項寫明新增 SCN-005（SCN-005）

全部 Scenario 於 2026-12-08 核准

## 重構步驟概要
任務清單在 [implementation-plan.md](./implementation-plan.md#實作步驟)。

## 風險與首要驗證

- **最大風險**：門檻設錯。設太高，大向量庫的查詢變慢、超過 helper 的 4 秒預算而降級成字面召回，而且這種降級不會報錯；設太低，小庫仍不穩定，CI 照樣偶發失敗。
- **風險等級與理由**：Medium。有一項重要未知（精確掃描與近似索引的延遲在多少列時交叉，真實 e5 向量在小庫是否也不穩定），失敗的影響有限：只影響語意召回這條選用路徑，而且 fail-open。
- **首要驗證**：主要實作前先實測，在 384 維向量下比較 1k／5k／10k／20k／50k 列的精確掃描與近似索引延遲；並以真實模型在小庫重跑不穩定重現，以 stub 向量確認精確掃描 12 次建庫都穩定。
- **選擇理由**：門檻是唯一的設計參數，延遲交叉點直接決定它；重現實驗同時確認精確掃描確實消除不穩定，而不是碰巧沒重現。
- **完成證據**：實作計畫步驟 1 記錄各列數的延遲數據、選定的門檻與理由；stub 重現實驗在精確路徑下 12 次建庫、每次 10 次查詢都回 4 列。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | SCN-003 怎麼在測試中觀察「走近似索引」：以 stub 建出超過門檻的庫太慢（1500 列 ingest 約十幾秒），可能需要測試用的門檻覆寫（例如環境變數），或讓 helper 輸出所走的路徑 | 已解決（2026-12-08 使用者選「環境變數覆寫門檻＋輸出 search 欄位（建議）」）：helper 讀 `MEMORIA_VECTOR_EXACT_MAX_ROWS`（預設 10000，不是非負整數時用預設值），stdout 多 `search: "exact" \| "index"`；core 只讀 `hits`，不受影響。代價是多一個調校用環境變數與一個輸出欄位 | SCN-003 的驗證方式；不影響 SCN-001、SCN-002、SCN-004 |
| TBD-2 | 大量 ingest 期間 recall 失敗的修法：根因是 rollback journal 下逐列 commit 的寫入鎖，fsync 慢時 helper 等鎖超過 1.5 秒（CI run 48009009410 第 6 次的 stderr 是 `SQLITE_BUSY: database is locked`）。本機 IO 壓力下各 5 輪：原本 1041 次失敗 466 次、helper 每 1 毫秒重試 2941 次失敗 45 次、向量庫改 WAL 9872 次 0 失敗 | 已解決（2026-12-08 使用者選「向量庫改 WAL（建議）」）：ingest 開庫時對 `file:` 的庫設 `PRAGMA journal_mode=WAL`，遠端不動，既有的庫在下一次 ingest 時切換；新增 SCN-005，概述的「不做」改寫。代價：`vectors.db` 旁多 `-wal`／`-shm` 檔，只複製 `vectors.db` 的備份在寫入中可能不完整；WAL 不支援網路檔案系統 | 新增 SCN-005；步驟 4 改為修正 |
| TBD-3 | [review-e5ac894.md](./review-e5ac894.md) 的建議 S-1、S-2、N-1～N-4 要不要處理 | 已解決（2026-12-08 使用者回覆「照建議」，六項都修）：S-1 busy timeout 那段測試先把庫切回 rollback journal，SCN-005 改成自己從 rollback 庫開始；S-2 `docs/OPERATIONS.md` 改成 WAL 的說明並補備份方式；N-1 helper 與 ingest 的註解改成 WAL 之後的實況；N-2 helper README 寫明沒有可嵌入的 entity 時不切換；N-3 helper README 補遠端也套用門檻與其代價；N-4 風險欄改寫、測試策略表補 SCN-005 | 不改驗收；修正後增量覆審 |
| TBD-4 | [review-af3f71d.md](./review-af3f71d.md) 的建議 N-5（三處文字把遠端庫說成 rollback journal、靠 busy timeout）、N-6（計畫把 8ebf411 的 CI 證據收進 review-e5ac894 修正段） | 已解決（2026-12-08 使用者選「兩項都修（建議）」）：N-5 改成遠端庫的 journal 模式由伺服器決定、busy timeout 只對本機庫有效；N-6 把 CI 證據移回 SCN-005 修正段 | 不改驗收；修正後增量覆審 |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-08 | 建立 issue（來源：issue-46 review-17a399f S-3、review-1774a88 S-4，使用者決定另開 issue 並於合併後建立）；使用者選定小向量庫改精確掃描、ingest 期間的失敗納入並先抓原因 |
| 2026-12-08 | SCN-001～SCN-004 核准 |
| 2026-12-08 | 步驟 1 實測定出門檻 10000 列；TBD-1 定案：環境變數覆寫門檻並輸出 search 欄位 |
| 2026-12-08 | 規格修訂：CI 重現 ingest 期間的失敗並查明根因，TBD-2 定案向量庫改 WAL，新增並核准 SCN-005，概述「不做」改寫；舊核准基線 49e62d9 |
| 2026-12-08 | 獨立審查 review-e5ac894.md：PASS（無 MUST FIX；建議 S-1、S-2、N-1～N-4 待決定） |
| 2026-12-08 | 審查建議全部照建議修正（TBD-3），待增量覆審 |
| 2026-12-08 | 增量覆審 review-af3f71d.md：PASS（無 MUST FIX、SHOULD FIX；建議 N-5、N-6 待決定） |
| 2026-12-08 | N-5、N-6 照建議修正（TBD-4），待增量覆審 |
| 2026-12-08 | 增量覆審 review-8a39816.md：PASS，沒有建議；狀態改為已完成，待合併 |

---
**建立日期**: 2026-12-08  
**分級**: Medium — helper、測試腳本與文件多檔修改，邏輯直觀  
**風險**: Medium — 門檻依實測決定；ingest 期間失敗的根因原本未知，已查明並修正（TBD-2）\
**狀態**: 已完成
