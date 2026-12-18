# Issue 53 - 被取代的記憶佔掉召回名額：先排除再取 top-k，讓現行記憶補滿

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

`recall` 預設不回傳被取代的記憶（`remember --supersedes`），但排除的時機太晚：各路由先取滿 top-k，`applyMemoryAttributes` 才把被取代的剔除，空出的名額不補。更新越頻繁的主題（版本、部署狀態）取代紀錄越多，回傳就越少，最差是 0 筆，看起來像沒有相關記憶。

2026-12-17 在維護者本機資料庫的副本量測（122 列標為被取代）：

- 實際案例：`--mode vector --top-k 5` 只回 1 筆；同一查詢加 `--include-superseded` 回 5 筆，改成 `--top-k 20` 回 19 筆。
- 以最近 120 則現行筆記的前 40 字當查詢，限定該筆記的 project、top-k 5。「少給」指不足 5 筆，而 top-k 20 查得到更多：

| 模式 | 少給的查詢 | 其中名額被取代的記憶佔用 |
|---|---|---|
| keyword | 14（1 個回 0 筆） | 14 |
| hybrid | 13 | 13 |
| vector | 16 | 15 |

這會影響 issue-52 剛開始累積的效益資料：該出現的記憶沒有出現，就沒有機會被評分。

本 issue 的原則是**召回的候選名單，等同於被取代的記憶不存在**。範圍是 `recall()`，所以 CLI、HTTP、SDK、UI 搜尋與 `wiki file-query` 一起生效。

不做：

- 不改取代標記的寫法、`brief`、`export`、prune 的規則，也不改 durable、時間衰減與效用加權的算法。
- 不修其他原因造成的不足，例如 tree 路由多個節點指向同一個 session、語意候選被 project 篩掉。
- 不重算 FTS 的 bm25 統計：被取代的記憶仍在索引裡，仍會影響詞的權重。

issue-34 的 TBD-1 在 2026-11-25 決定「superseded 造成的不足不補」。使用者 2026-12-17 看過上述量測案例後同意另開本 issue，取代那個決定。

## 現況

**現行 review**: review-5fde240.md

## 快速導覽

```diff
 recall(query, top_k)
-  各路由取 top_k（含被取代的）
-  融合、剔除被取代的 → 名額空著
+  各路由排除被取代的，再取 top_k
+  融合 → 名額由現行記憶補上
   效用加權、合併同一則筆記、截斷
```

## 關鍵差異

| 項目 | 變更前 | 變更後 |
|------|--------|--------|
| 名額 | 被取代的記憶佔用後空著 | 由下一筆現行記憶補上 |
| 關鍵字索引只命中被取代的記憶 | 回 0 筆（keyword） | 照「索引查不到」處理，改用既有的逐字比對，可能回傳較弱的命中 |
| `route_mode`、`fallback_used` | 剔除前決定，被取代的也算 | 依排除後的候選決定 |
| `--include-superseded` | 回傳被取代的記憶 | 不變 |

## 涉及檔案

```text
src/core/
├── db/recall.ts             # 可改：keyword（FTS 與 LIKE）、tree 路由先排除再截斷
├── db/memory-attributes.ts  # 可改：提供被取代記憶的查詢條件；既有剔除保留當最後一道
├── recall-vector.ts         # 可改：語意候選先排除再截斷，向 helper 多要的筆數
├── memoria.ts               # 可改：recall() 把 include_superseded 傳給各路由
└── db/brief.ts              # 不可觸及
skills/memoria-vector/       # 不可觸及：helper 的輸入輸出與 100 筆上限不變
tests/                       # 可改：新增 node:test
scripts/test-memory-attributes.sh、scripts/test-vector-recall.sh  # 可改：新增斷言
docs/API.md、docs/CLI.md 與兩者的 .zh-TW.md、docs/agents/architecture.md、AGENTS.md、CHANGELOG.md  # 常青文件
```

## Gherkin 驗收劇本

```gherkin
Feature: 被取代的記憶不佔召回名額

  Background:
    Given 一個已初始化的隔離資料根
    And 沒有帶 include_superseded，除非 Scenario 另外寫明

  @SCN-001
  Scenario Outline: 名額由現行記憶補滿
    Given 查詢相符的記憶中，排名最前的 5 則已被取代，另有 5 則現行記憶
    When 以 <mode> 模式、top_k 5 執行 recall
    Then 回傳 5 則不同的現行記憶
    And 沒有任何一筆是被取代的記憶

    Examples:
      | mode    |
      | keyword |
      | hybrid  |
      | vector  |

  @SCN-002
  Scenario: tree 模式中被取代的記憶不佔節點名額
    Given 分數最高的節點，來源都是被取代的記憶，後面另有現行記憶的節點
    When 以 tree 模式執行 recall，top_k 等於被取代的節點數
    Then 回傳後面節點的現行記憶，而不是 0 筆

  @SCN-003
  Scenario: 只靠語意找得到的現行記憶不會被擠掉
    Given 語意排名中，被取代的記憶佔滿 top_k 的 3 倍，之後才是一則關鍵字查不到的現行記憶
    When 以 vector 模式執行 recall
    Then 回傳包含那則現行記憶
    And 這次召回只執行一次語意查詢 helper

  @SCN-004
  Scenario: 現行記憶不足時只回實際有的
    Given 與查詢相符的記憶有 3 則被取代、2 則現行
    When 以 top_k 5 執行 recall
    Then 回傳那 2 則現行記憶
    And 不以被取代的記憶湊數

  @SCN-005
  Scenario: 明確要求時仍看得到被取代的記憶
    Given 與 SCN-001 相同的資料
    When 帶 include_superseded 執行 recall
    Then 回傳的命中、順序、分數與 meta 和變更前相同，被取代的命中帶 superseded_by

  @SCN-006
  Scenario: 沒有被取代的記憶時結果不變
    Given 資料根裡沒有任何記憶被取代
    When 以四種模式分別執行 recall
    Then 回傳的命中、順序、分數與 meta 和變更前相同

  @SCN-007
  Scenario: meta 依排除後的候選說明結果
    Given 關鍵字只命中被取代的記憶，語意索引找到現行記憶
    When 以 vector 模式執行 recall
    Then route_mode 為 vector，而不是 hybrid_vector
    And vector_hits 只計現行記憶

  @SCN-008
  Scenario: 讀不到取代標記時召回照常回應
    Given 資料庫沒有 memory_attributes 表，或讀取該表失敗
    When 執行 recall
    Then 回傳結果與變更前相同，不回報錯誤
```

比較「與變更前相同」時，排除每次都不同的 `recall_id`、`latency_ms`、`timestamp`，以及分數隨當下時間衰減的微小差異。

## Gherkin 核准紀錄
- **核准 commit**: 86436f5
- **核准來源**: 2026-12-17 使用者看過 8 條驗收條件與三項建議後回覆「都照建議與核准」（SCN-001～SCN-008）

全部 Scenario 於 2026-12-17 核准。

## 風險與首要驗證

- **最大風險**：改到所有召回入口共用的路徑，讓沒有取代標記的查詢結果也跟著變，或讓召回因為讀標記失敗而中斷。
- **風險等級與理由**：Medium。GitNexus impact（2026-12-17，upstream）`recallVector` 為 HIGH，影響 HTTP、UI、CLI recall 與 `setup` 的語意檢查；`recallKeyword` 為 LOW，但同樣由 `recall()` 使用。沒有 migration、不寫入資料，退回舊版即可復原。
- **首要驗證**：改程式前，先把四種模式在「沒有標記」與「帶 include_superseded」兩種情況的輸出存成基準測試（SCN-005、SCN-006）。
- **選擇理由**：只有被取代的記憶該改變結果，其他都應逐筆相同，用改動前的輸出對照最直接。
- **完成證據**：基準測試在改動前後都通過；SCN-001～SCN-004、SCN-007 的斷言改動前失敗、改動後通過；在真實資料副本重跑概述的 120 個查詢，因被取代的記憶而少給的查詢降為 0，且沒有查詢回傳得比改動前少。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | SCN-001～SCN-006、SCN-008：候選名單等同於被取代的記憶不存在，四種模式與所有召回入口一起生效。有被取代的記憶時，其他命中的順序可能改變；原本回 0 筆的 keyword 查詢可能改回較弱的命中 | 已解決：2026-12-17 使用者照建議接受 | SCN-001～SCN-006、SCN-008 |
| TBD-2 | SCN-007：route_mode 與 fallback_used 改依排除後的候選決定，文件目前寫的是「剔除前決定」。升級前後的 routeUtility 分組讀數會有一個斷點 | 已解決：2026-12-17 使用者照建議接受，斷點寫進 CHANGELOG | SCN-007 |
| TBD-3 | helper 一次最多回 100 筆，本 issue 不改這個上限。top_k 較大（約 34 以上，含固定取 50 的 UI 搜尋）時，沒有多餘額度替被取代的記憶補位，只靠語意找得到的記憶仍可能少給 | 已解決：2026-12-17 使用者照建議接受為已知限制，寫進常青文件 | SCN-003 只保證總需求在 100 筆以內 |
| TBD-4 | review-34d098d SF-3：TBD-3 的限制不只發生在 top_k 約 34 以上。被取代的記憶在索引裡佔滿 100 筆時，任何 top_k 都可能少給只靠語意找得到的記憶；34 只是完全沒有餘額的起點 | 已解決：2026-12-17 常青文件與 CHANGELOG 照實際條件改寫。上限仍是 TBD-3 接受的 100 筆，SCN-003 的保證範圍不變 | SCN-003 |
| TBD-5 | review-5fde240 的兩項 NICE TO HAVE：NH-4 API 文件新段落的位置讓後一句「兩個欄位都不會出現」的指涉不清楚；NH-5 保存的 review-34d098d 第 113 行少一個「我」字 | 不影響本次交付：現在修正會讓 PASS 失效、需要再次覆審；不修則記錄於此 | 不影響任何 Scenario |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-17 | 建立；量測少給的頻率與原因，SCN-001～SCN-008 待核准 |
| 2026-12-17 | 核准 SCN-001～SCN-008，TBD-1～TBD-3 照建議 |
| 2026-12-17 | 步驟 1～4 完成，待獨立審查 |
| 2026-12-17 | 獨立審查 review-34d098d 判 RETURN TO execute-task（MUST FIX 1 項、SHOULD FIX 3 項、NICE TO HAVE 3 項），全部處理 |
| 2026-12-17 | 增量覆審 review-5fde240 判 PASS（MUST FIX 與 SHOULD FIX 皆無，NICE TO HAVE 2 項），待使用者同意合併 |
| 2026-12-18 | 使用者同意合併與推送；fast-forward 進 main；狀態改為已完成 |
| 2026-12-18 | 推送後 CI run 50199197390 十個 job 全部通過（含 macOS 與 Ubuntu 的 npm 安裝、Node 22.16.0 smoke、打包與 no-clone 安裝） |

---
**建立日期**: 2026-12-17  
**分級**: Medium（三條召回路由與標籤，多檔案但邏輯直觀；零新依賴、無 migration）  
**風險**: Medium — recall 是共用核心路徑，承諾沒有取代標記時結果不變\
**狀態**: 已完成
