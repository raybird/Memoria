# Issue 53 實作計畫

風險與首要驗證見 [README](./README.md#風險與首要驗證)。全部 Scenario 已於 2026-12-17 核准。

## 設計方案

- **排除的位置**：各路由在自己的截斷之前排除，不在融合後加深視窗重跑。後者的深度要猜，取代紀錄夠多時仍補不滿，也會讓其他命中多一種換位的原因。
- **共用條件**：`src/core/db/memory-attributes.ts` 提供「哪些 ref 被取代」的查詢。沒有資料表、沒有標記或讀取失敗時回空集合，各路由就走原本的路徑。判斷只看該列自己的 `superseded_by`，與現在相同，不追取代鏈。
- **keyword**：FTS 與 LIKE 的 SQL 在 `LIMIT` 前排除。FTS 排除後為空時，沿用既有規則改走 LIKE。
- **tree**：節點的來源 session 全部被取代時，不進入節點截斷；只有部分來源被取代時，保留節點、略過那些 session。`last_synced_at` 只更新有回傳的節點，被取代的節點因此不再因為召回而被當成活躍，影響 stale 清理的判斷時機，需在步驟 4 確認既有 prune 測試不變。
- **vector**：向 helper 要的筆數為 `top_k × 3 + 被取代的向量筆數`，上限 100。取回後先去掉被取代的，再保留前 `top_k × 3` 筆當候選，所以沒有標記時筆數與候選都與現在相同。一次召回仍只執行一次 helper，helper 不改。量測：向 helper 要 15、60、150 筆（實際上限 100），中位數都約 0.98 秒，時間主要花在載入模型。
- **recall()**：把 `include_superseded` 傳給各路由。帶了就完全走原本的路徑。`applyMemoryAttributes` 的剔除保留，當最後一道。
- **標籤與 `vector_hits`**：計算程式不變，輸入換成排除後的候選。

## 實作步驟

1. 📝 **基準（SCN-005、SCN-006、SCN-008）** — 在 `tests/` 以隔離資料根與固定回傳的假 helper，存下四種模式的輸出字面值：沒有標記、帶 `include_superseded`、沒有 `memory_attributes` 表。相依：無。
   - 完成判準：在未修改的程式碼上通過，連跑 3 次結果相同。
2. 📝 **keyword、hybrid、tree（SCN-001、SCN-002、SCN-004）** — 先寫斷言取得紅燈，再改 `db/recall.ts` 與 `recall()`。相依：步驟 1。
   - 完成判準：斷言轉綠；步驟 1 的基準不變；`test-memory-attributes.sh` 全綠。
3. 📝 **vector 與標籤（SCN-001、SCN-003、SCN-007）** — 先寫斷言取得紅燈，再改 `recall-vector.ts`。假 helper 記錄呼叫次數與收到的 `topK`。相依：步驟 2。
   - 完成判準：斷言轉綠；helper 只執行一次；`test-vector-recall.sh` 全綠。
4. 📝 **真實資料對照、回歸與文件（全部 Scenario）** — 在資料庫副本重跑 README 概述的 120 個查詢，比較改動前後。相依：步驟 3。
   - 完成判準：因被取代的記憶而少給的查詢為 0，沒有查詢回傳得比改動前少；CI 五組與 `test:unit` 全綠；常青文件中「標籤在去掉被取代的記憶之前決定」的說法已更新，CHANGELOG 寫明結果與 `routeUtility` 讀數的變化。

## 測試策略

| 驗收編號 | 層級 | 期望值來源 |
|---|---|---|
| SCN-001～SCN-004、SCN-007 | `tests/` 呼叫 core `recall()`，真實 SQLite、假 helper | 人工排定的 fixture，預期 id 寫成字面值 |
| SCN-005、SCN-006、SCN-008 | 同上，改動前後對照 | 未修改程式碼的輸出字面值 |
| SCN-001 | `scripts/test-memory-attributes.sh` 加一段 CLI 端到端 | 同上 |

單元與外部行為在同一層（`recall()` 的回傳）即可觀察，紅燈合併；CLI 那一段確認旗標確實傳到 core。

## 檢查清單

- [ ] 改 symbol 前跑 GitNexus impact，提交前跑 detect_changes（worktree 內改用 `git diff --stat main`）
- [ ] 跑測試前清掉地雷 M-4 的環境變數
- [ ] 常青文件中英文版本同步
- [ ] 獨立審查
