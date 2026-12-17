# Issue 53 實作計畫

風險與首要驗證見 [README](./README.md#風險與首要驗證)。全部 Scenario 已於 2026-12-17 核准。

## 設計方案

- **排除的位置**：各路由在自己的截斷之前排除，不在融合後加深視窗重跑。後者的深度要猜，取代紀錄夠多時仍補不滿，也會讓其他命中多一種換位的原因。
- **共用條件**：`src/core/db/memory-attributes.ts` 提供「哪些 ref 被取代」的查詢。沒有資料表、沒有標記或讀取失敗時回空集合，各路由就走原本的路徑。判斷只看該列自己的 `superseded_by`，與現在相同，不追取代鏈。
- **keyword**：FTS 與 LIKE 的 SQL 在 `LIMIT` 前排除。FTS 排除後為空時，沿用既有規則改走 LIKE。
- **tree**：節點的來源 session 全部被取代時，不進入節點截斷；只有部分來源被取代時，保留節點、略過那些 session。`last_synced_at` 只更新有回傳的節點，被取代的節點因此不再因為召回而被當成活躍，影響 stale 清理的判斷時機，需在步驟 4 確認既有 prune 測試不變。
- **vector**：有任何被取代的 ref 時，直接向 helper 要它的上限 100 筆（`top_k × 3` 更大時照舊），不依 ref 數估算：一則記憶在索引裡的名稱數不固定，匯入的 session 有三個名稱卻只標一個 ref（review-34d098d MF-1）。取回後先去掉被取代的，再保留前 `top_k × 3` 筆當候選。tree 節點或 skill 名稱由多則記憶共用時，對應到其中最新的現行記憶，全部被取代才排除，所以沒有標記時筆數與候選都與現在相同。一次召回仍只執行一次 helper，helper 不改。量測：向 helper 要 15、60、150 筆（實際上限 100），中位數都約 0.98 秒，時間主要花在載入模型。
- **recall()**：把 `include_superseded` 傳給各路由。帶了就完全走原本的路徑。`applyMemoryAttributes` 的剔除保留，當最後一道。
- **標籤與 `vector_hits`**：計算程式不變，輸入換成排除後的候選。

## 實作步驟

1. ✅ **基準（SCN-005、SCN-006、SCN-008）** — 在 `tests/` 以隔離資料根與固定回傳的假 helper，存下四種模式的輸出字面值：沒有標記、帶 `include_superseded`、沒有 `memory_attributes` 表。相依：無。
   - 完成判準：在未修改的程式碼上通過，連跑 3 次結果相同。
   - 完成證據：✅ 2026-12-17。`tests/recall-superseded.test.ts` 的 SCN-005、SCN-006、SCN-008 共 14 個測試，期望值是未修改程式碼（`86436f5`）的輸出字面值：每筆命中的 id、順序、分數（取 4 位小數）、relevance、`superseded_by`，以及 `route_mode`、`fallback_used`、`vector_hits`、`confidence`、`confidence_basis`。`node --import tsx --test tests/recall-superseded.test.ts` 連跑 3 次都是 pass 14、fail 0。SCN-008 分別涵蓋沒有資料表，以及資料表存在但缺欄位、查詢會拋錯。
2. ✅ **keyword、hybrid、tree（SCN-001、SCN-002、SCN-004）** — 先寫斷言取得紅燈，再改 `db/recall.ts` 與 `recall()`。相依：步驟 1。
   - 完成判準：斷言轉綠；步驟 1 的基準不變；`test-memory-attributes.sh` 全綠。
   - 完成證據：✅ 2026-12-17。
     - 紅燈：SCN-001 keyword、hybrid、LIKE 路徑，SCN-002，SCN-004 keyword、hybrid，以及「索引只命中被取代的記憶時改走逐字比對」在未實作時都因回 0 筆而失敗。外部行為與底層行為都在 `recall()` 的回傳上觀察，紅燈合併。
     - 實作：`loadSupersededRefs` 一次讀出被取代的 ref，`recall()` 交給各路由。FTS 與 LIKE 共用 `buildScopeClause` 的 `NOT IN`，以一個 JSON 參數傳入，不受 SQLite 參數上限影響；tree 排除來源全部被取代的節點，並略過節點裡被取代的 session。
     - 綠燈：同檔 pass 26、fail 0，基準不變。`test-memory-attributes.sh` 新增 C2 段；同一支腳本改用 main 的建置時，C2 失敗（`keyword: want live notes 1,2,3, got ''`）。
     - 反向改壞：分別拿掉 tree 節點、FTS、LIKE session、LIKE event 的排除，以及讓 `include_superseded` 也排除，每一項都至少有一個測試失敗。
     - `last_synced_at`：只更新有回傳的節點，`test-prune.sh` 結果見步驟 4。
3. ✅ **vector 與標籤（SCN-001、SCN-003、SCN-007）** — 先寫斷言取得紅燈，再改 `recall-vector.ts`。假 helper 記錄呼叫次數與收到的 `topK`。相依：步驟 2。
   - 完成判準：斷言轉綠；helper 只執行一次；`test-vector-recall.sh` 全綠。
   - 完成證據：✅ 2026-12-17。
     - 紅燈：SCN-001 vector、SCN-003（只靠語意找得到的記憶沒有回傳）、SCN-004 vector、SCN-007（`route_mode` 為 `hybrid_vector`）在未實作時失敗。
     - 綠燈：假 helper 記錄每次收到的 `topK`，斷言一次召回只執行一次；沒有標記時仍要 15 筆；top_k 30 時要的筆數在 90 到 100 之間。GitNexus impact `recallVector` 為 HIGH，已告知使用者。
     - 反向改壞：拿掉多要的筆數，或拿掉候選的排除，SCN-003 都會失敗。
4. ✅ **真實資料對照、回歸與文件（全部 Scenario）** — 在資料庫副本重跑 README 概述的 120 個查詢，比較改動前後。相依：步驟 3。
   - 完成判準：因被取代的記憶而少給的查詢為 0，沒有查詢回傳得比改動前少；CI 五組與 `test:unit` 全綠；常青文件中「標籤在去掉被取代的記憶之前決定」的說法已更新，CHANGELOG 寫明結果與 `routeUtility` 讀數的變化。
   - 完成證據：✅ 2026-12-17。
     - 真實資料：同一時間點的資料庫副本兩份，main（`86436f5`）與本分支各跑 120 個查詢 × 四種模式，帶與不帶 `include_superseded`（真實 e5 語意索引）。

       | 模式（top-k 5） | 少給的查詢 | 回 0 筆 | 比改動前少 | 結果有變 | 耗時中位數 |
       |---|---|---|---|---|---|
       | keyword | 14 → 0 | 1 → 0 | 0 | 23 | 8.1 → 9.0 毫秒 |
       | hybrid | 13 → 0 | 0 → 0 | 0 | 34 | 11.3 → 15.2 毫秒 |
       | vector | 16 → 0 | 0 → 0 | 0 | 35 | 1182 → 1208 毫秒 |
       | tree | 114 → 114 | 未統計 | 0 | 28 | 2.9 → 4.1 毫秒 |

       tree 的不足來自多個節點指向同一個 session，不在本 issue 範圍；top-k 20 時有 57 個查詢回得比改動前多，沒有變少的。四種模式帶 `include_superseded` 時，命中的 id、順序、`route_mode`、`vector_hits` 全部相同。結果有變的查詢都屬於 TBD-1 接受的範圍。
     - 回歸（清掉地雷 M-4 的變數）：check、build、`dist/cli.mjs --help`、`bash -n install.sh`、`release:docs-check` 通過；`test:unit` pass 112、fail 0；CI 五組共 32 支腳本 exit 皆 0。`test-memory-attributes` 第一次失敗，原因是新段落插在 (C) 段中間、換掉了後面 brief 檢查用的資料根；移到 (C) 段之後重跑 exit 0，程式沒有改。
     - 文件：API、CLI 的中英文版、OPERATIONS、architecture、AGENTS.md、CHANGELOG 的 `[Unreleased]`。
     - 精煉：三條路由共用一份 ref 集合，keyword 兩條 SQL 與 tree 的來源查詢共用 `buildScopeClause`，沒有再合併的必要，no-op。
5. ✅ **處理 review-34d098d 的發現（MF-1、SF-1～SF-3、NH-1～NH-3）** — 相依：步驟 3。
   - 完成判準：每項先有失敗的測試或可查證的文件差異，再修正；步驟 4 的對照與回歸重跑。
   - 完成證據：✅ 2026-12-17。
     - 紅燈：新增 6 個測試，其中 3 個在 `34d098d` 失敗：9 個被取代的匯入 session 佔 27 個名稱（MF-1）、共用 tree 節點與共用 skill 名稱（SF-1）。另外 3 個保護既有行為：tree 節點的來源、讀取筆數的計算、helper 回得比要求多。
     - 綠燈：同檔 pass 32、fail 0。MF-1 改為直接要 100 筆；SF-1 改為取最新的現行來源，原本的重複查找一併移除。
     - 反向改壞：舊公式、節點只看最新來源、skill 只看最新事件、`mem_node` 不排除、讀取筆數不限或一律限制、tree 節點內不略過被取代的 session，每一項都至少有一個測試失敗。
     - 文件：SF-3 改寫 100 筆限制的條件；NH-1 移成獨立段落；NH-2 補 prune 的影響；NH-3 移除沒有用到的匯出。
     - 真實資料重跑（方法同步驟 4）：keyword、hybrid、tree 的少給、變少與結果有變的查詢數和步驟 4 相同。vector 少給 16 → 0，top-k 5 與 20 都沒有查詢變少，結果有變 36，帶 `include_superseded` 時全部相同，耗時中位數 1109 → 1131 毫秒。
     - vector 第一次重跑作廢：`test-vector-recall.sh` 在 worktree 的 `skills/memoria-vector/node_modules` 留下不含模型套件的依賴，helper 優先載入它，新版全部回 `vector_unavailable`。上列數字取自不含那份依賴的匯出副本，兩邊 360 次召回的 `route_mode` 都是 `hybrid_vector`。
     - 回歸（同步驟 4 的清單）：38 項全部通過，`test:unit` pass 118、fail 0。

## 測試策略

| 驗收編號 | 層級 | 期望值來源 |
|---|---|---|
| SCN-001～SCN-004、SCN-007 | `tests/` 呼叫 core `recall()`，真實 SQLite、假 helper | 人工排定的 fixture，預期 id 寫成字面值 |
| SCN-005、SCN-006、SCN-008 | 同上，改動前後對照 | 未修改程式碼的輸出字面值 |
| SCN-001 | `scripts/test-memory-attributes.sh` 加一段 CLI 端到端 | 同上 |

單元與外部行為在同一層（`recall()` 的回傳）即可觀察，紅燈合併；CLI 那一段確認旗標確實傳到 core。

## 檢查清單

- [x] 改 symbol 前跑 GitNexus impact，提交前跑 detect_changes（worktree 內改用 `git diff --stat main`）
- [x] 跑測試前清掉地雷 M-4 的環境變數
- [x] 常青文件中英文版本同步
- [ ] 獨立審查
