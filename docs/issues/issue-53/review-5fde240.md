# 審查報告
- 範圍：完整交付範圍（issue-53，分支 `issue-53-superseded-slots`），本輪為增量覆審
- Reviewed BASE SHA：86436f5fb7ffe4769badceb6f45f1eec6b8fb48a
- Reviewed HEAD SHA：5fde240e3886f458905ee5baf733dfd7d24ddfc4
- Reviewed patch-id：64cfb4e3a7118200e816eedc13a44b82a913ed11
- 獨立 reviewer：Claude subagent（opus），未參與實作；與上一份報告同一位
- 增量覆審：上一份報告 `review-34d098d.md`（RETURN TO execute-task），增量範圍 `34d098d..5fde240`。三項條件成立：34d098d 是新 HEAD 的祖先、merge-base 仍是原 BASE、上一份報告綁定 34d098d 且涵蓋完整交付範圍

## 問題與風險

- MUST FIX：無
- SHOULD FIX：無
- NICE TO HAVE：
  - **NH-4**　`docs/API.md:93-97`、`docs/API.zh-TW.md:89-92`：新段落插在兩個 meta 欄位的清單與「Neither field appears…／兩個欄位都不會出現」之間。新段落自己也提到三個欄位，`Neither field` 指的是哪兩個因此變得不清楚。把新段落移到那句之後即可。
  - **NH-5**　`docs/issues/issue-53/review-34d098d.md:113`：與我交回的內容逐行比對，只有這一行不同，原文「**我**同時執行的 `test-vector-recall.sh`」少了「我」字。其餘 118 行相同，結論與數據不受影響。要原樣存檔的話補回即可。

## 上一份發現的處理結果

| 編號 | 結論 | 確認方式 |
|---|---|---|
| MF-1 | 已修好 | 原重現腳本的 6 種組合（top_k 1、2、3、5，3～16 則被取代的匯入 session）都改為要 100 筆，並回傳現行記憶。換回舊公式，新測試會失敗 |
| SF-1 | 已修好 | 共用 topic 節點時 vector 與 tree 都回 `s-live`；同名 skill 回較舊的現行事件 `ev1`。`resolvesToExcluded` 已移除，重複查找一併消失 |
| SF-2 | 已修好 | 上次全過的 tree 來源條件、`mem_node` 排除、skill 對應、讀取筆數不限與一律限制，現在各自都有測試失敗 |
| SF-3 | 已修好 | CHANGELOG 與 API 中英文版都改成「被取代的記憶佔滿 100 筆」這個實際條件，並說明 34 是沒有餘額的起點，與實測相符 |
| NH-1 | 已修好 | 移成獨立段落，中英文版都回到兩個欄位（位置見 NH-4） |
| NH-2 | 已修好 | CHANGELOG 敘述正確。BASE 在共用 topic 的情況下，tree 召回會把被取代 session 的 level 2 節點標為使用過，新 HEAD 不會 |
| NH-3 | 已修好 | `src/core/index.ts` 的匯出已移除，型別檢查與建置通過 |

## 已查核維度

### 增量內每個變動檔案

| 檔案 | 結論 |
|---|---|
| `src/core/recall-vector.ts` | 正確，詳見下節 |
| `src/core/index.ts` | 只移除未使用的匯出 |
| `tests/recall-superseded.test.ts` | 新增 6 個測試，期望值為人工排定的字面 id，獨立於實作。在 34d098d 有 3 個失敗，與計畫所記相同 |
| `CHANGELOG.md`、`docs/API.md`、`docs/API.zh-TW.md` | 與程式行為一致，另見 NH-4 |
| `docs/agents/architecture.md` | 補上共用節點與 skill 名稱的對應規則，正確 |
| `docs/issues/issue-53/README.md` | 新增 `## 現況`（位置正確）、TBD-4 與 Timeline；Scenario 沒有變動 |
| `docs/issues/issue-53/implementation-plan.md` | 設計說明已更正；步驟 5 的證據我能重現的部分都相符 |
| `docs/issues/issue-53/review-34d098d.md` | 見 NH-5 |

### 沒有被取代的 ref 時是否與 BASE 逐筆相同：是
- **隨機比對**：從真實向量庫抽名稱，混入 `skill:`、共用 topic 節點、不存在與格式不合的名稱。250 次召回涵蓋 top_k 1～50、project 與時間過濾，四分之一讓 helper 回得比要求多。清掉取代標記、帶 `include_superseded` 各跑一輪，命中、順序、類型、`node_id`、`route_mode`、`vector_hits` 與 helper 收到的筆數，差異都是 0。
- **`nodeSourceStmt` 拿掉 `LIMIT 1`**：風險在同一時間戳記的排序可能改變。3000 個人造節點（含大量同時間來源）與真實資料 2187 個節點，第一筆都相同。
- **skill 名稱提早查表**：沒有排除時 `maxNames` 等於全部名稱，不會多查或少查；對照表仍只建一次。
- **`maxNames`**：只在實際多要時才限制筆數。top_k 34 以上要的筆數與 BASE 相同。

### 真實資料重跑（BASE 對新 HEAD，真實 e5 索引，各 120 個查詢）
使用不含 `skills/memoria-vector/node_modules` 的匯出副本，兩邊 vector 的 `route_mode` 全部是 `hybrid_vector`，沒有降級。

| 模式（top_k 5） | 少給的查詢 | 比改動前少 |
|---|---|---|
| keyword | 14 → 0 | 0 |
| hybrid | 13 → 0 | 0 |
| tree | 114 → 114（不在範圍） | 0 |
| vector | 16 → 0 | 0 |

- top_k 20 時，四種模式都沒有查詢變少。
- 帶 `include_superseded` 時，四種模式各 120 個查詢的 id、順序與 meta 全部相同。
- 清掉取代標記後，vector 40 個查詢 × 三種設定全部相同。
- vector 命中或順序有變的查詢為 36 個，與計畫所記相同。

### 受影響的驗收
- SCN-003：**通過**，上一份的「未完全滿足」已解除。
- SCN-001、SCN-004～SCN-008：在新 HEAD 重跑通過，結論不變。SCN-002 的 tree 程式沒有改動，測試同樣重跑通過。

### TBD-4 是否需要使用者決策：不需要
- TBD-3 已接受「helper 上限 100 筆不改」，影響欄也寫明 SCN-003 只保證總需求在 100 筆以內。TBD-4 沒有改變這個上限或保證範圍，只更正發生條件的描述，文字也沒有宣稱使用者另外核准，標為已解決可以接受。
- 使用者當時看到的說法是「top_k 約 34 以上」，現在的條件比那個寬。建議請使用者同意合併時主動提一句。
- 目前餘額足夠：40 個真實查詢中，前 100 筆裡被取代的名稱中位數為 7、最多 37，而 top_k 5 只需要 15 筆現行候選。取代紀錄會累積，日後可能縮小。

### 品質
- 新寫法比上一版少一個公式與一個函式，節點與 skill 採同一條規則，沒有新的重複邏輯。
- 兩個提交都沒有 AI 署名。

其餘沿用 `review-34d098d.md`：keyword 與 tree 路由、過濾組合、issue-34 補滿、其他呼叫端、遙測、安全與核准來源。這些程式在增量內沒有改動。

### 實際執行的命令
都在 `git archive` 匯出的副本執行，並清掉指定的環境變數；只有真實 e5 比對與餘額量測刻意設定 `LIBSQL_URL`，指向向量庫副本。
- `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`bash -n install.sh`、`pnpm run release:docs-check`：通過。
- `pnpm run test:unit`：pass 118、fail 0。
- `tests/recall-superseded.test.ts`：新 HEAD pass 32、fail 0；34d098d pass 29、fail 3；BASE pass 16、fail 16。
- CI 五組共 32 支 `scripts/test-*.sh`：exit 全為 0。
- 19 項改壞測試，17 項會讓測試失敗。剩下兩項不影響判定：拿掉最後一道剔除（有意保留的防線），以及 top_k 34 以上少要筆數（helper 本來就只回 100 筆）。

### 限制
- 沒有執行：npm-install 組、release 組、Node 22.16.0 的 min-node-smoke，也沒有重跑 GitNexus。同時間戳記的排序只在本機的 SQLite 3.50.4 驗證過。
- 沒有重現計畫所記的耗時中位數，因為我的比對是兩版同時執行，時間不可比。
- 沒有修改 worktree，也沒有寫入 `~/.memoria`；真實資料副本與比對輸出已刪除。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
