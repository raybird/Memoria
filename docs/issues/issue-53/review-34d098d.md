# 審查報告
- 範圍：完整交付範圍（issue-53，分支 `issue-53-superseded-slots`）
- Reviewed BASE SHA：86436f5fb7ffe4769badceb6f45f1eec6b8fb48a
- Reviewed HEAD SHA：34d098d3b62d32ab918976042325a6b58e989611
- Reviewed patch-id：36942fb1db8e81a9f1ca7944856bce9c0d4a6b4c
- 獨立 reviewer：Claude subagent（opus），未參與實作

## 問題與風險

### MUST FIX

**MF-1　語意路由多要的筆數算錯，非筆記類的被取代記憶仍會擠掉現行記憶，不符 SCN-003**
- 位置：`src/core/recall-vector.ts:411-412`。同一個錯誤前提也寫在 `docs/issues/issue-53/implementation-plan.md:11`。
- 原因：公式 `wanted + excludeRefs.size * 2` 假設一個 session 在索引裡最多有 `session:` 與 `mem_node:` 兩個名稱。實際上 `buildMemoryIndex` 替每個 session 建 topic 與 session 兩個節點，兩者都以它為來源，bridge payload 也都會送出，所以最多有三個名稱。
- 筆記不受影響：一則筆記標兩個 ref，共四個名稱，剛好抵得過。以 `--supersedes` 取代匯入的 session 或 `gitsum-*` session 時只標一個 ref，卻有三個名稱，每則少算一個。
- 重現：用真實的 `remember`、`rememberNote` 建資料，名稱取自 `memory_node_sources`，helper 為假的。被取代的 session 排在前面，接著是一則關鍵字查不到的現行記憶：

  | top_k | 被取代的 session | 佔用名稱 | 實際要的筆數 | 結果 |
  |---|---|---|---|---|
  | 1 | 3 | 9 | 9 | 0 筆，`vector_hits` 0 |
  | 3 | 9 | 27 | 27 | 0 筆，`vector_hits` 0 |
  | 5 | 15 | 45 | 45 | 0 筆，`vector_hits` 0 |

- 判 MUST FIX 的理由：這些情境都符合 SCN-003 的 Given（被取代的佔滿 top_k 的 3 倍），總需求也遠低於 TBD-3 接受的 100 筆上限，不在已知限制內。
- 實際影響：不比 main 差，觸發條件也窄，需要至少 `3 × top_k` 則這類 session 全排在前面。維護者資料庫有 122 個被取代的 ref，top_k 5 時已要到 100 筆，目前不會碰到。
- 建議：係數改成 3；或有任何被取代的 ref 時直接要 100 筆，計畫自己的量測顯示 15 與 100 筆耗時相同，公式也可省掉。我在副本把係數改成 3，上述情境全部回傳現行記憶，原測試 26 個全過。
- 請補一個以非筆記 session 為被取代對象、並含 `mem_node:` 名稱的 SCN-003 測試，同時更正註解與計畫。

### SHOULD FIX

**SF-1　語意路由遇到共用名稱時，最新來源被取代就整個略過，沒有改用仍有效的來源**
- 位置：`src/core/recall-vector.ts:307`、`:323`、`:344-350`。
- 情境一：同一個 topic 節點有 `s-live`（現行）與較新的 `s-old`（被取代），helper 回該 topic 名稱。vector 模式回 0 筆；tree 模式對同一份資料會正確回 `s-live`。
- 情境二：兩個 skill 事件同名，較新的被取代。`skill:<slug>` 回 0 筆，較舊的現行事件沒有被採用。
- 這與「候選名單等同於被取代的記憶不存在」的原則不一致，三條路由的行為也不同。main 同樣回 0 筆，所以不是退步。
- 真實資料副本有 8 個混合來源節點，目前最新來源都是現行的，因此現況不受影響。
- 建議：`nodeSourceStmt` 加上排除條件，建 skill 對照表時略過被取代的事件。這樣 `resolvesToExcluded` 對 `mem_node` 與 `skill` 的重複查找也能省掉。

**SF-2　有幾段排除邏輯拿掉後，測試仍全過**
- 位置：`tests/recall-superseded.test.ts`。在副本逐一改壞，下列各項都是 pass 26、fail 0：
  - 拿掉 tree 節點內略過被取代 session 的條件（`src/core/db/recall.ts:369`）。計畫寫有此行為，但沒有測試保護；計畫的改壞清單也沒有宣稱涵蓋它。
  - 拿掉 `mem_node:` 或 `skill:` 名稱的排除判斷。測試只用過 `session:` 與 `decision:` 名稱。
  - 把多要的係數從 2 改成 1，所以 MF-1 沒有被測到。
  - 把 `maxNames` 改成不限或一律 `wanted`。helper 回得比要求多時的行為沒有測試。
- 建議至少補混合來源節點（tree 與 vector 各一），以及 `skill:` 名稱。

**SF-3　文件把 100 筆限制寫成只在 top_k 約 34 以上發生，實際上任何 top_k 都可能**
- 位置：`CHANGELOG.md:8`、`docs/API.md:90-92`、`docs/API.zh-TW.md:87-88`。
- 重現：top_k 5，50 則被取代的筆記（100 個名稱）排在前面，helper 已要到 100 筆，仍回 0 筆。
- 真正的條件是「被取代的名稱加上需要的候選超過 100 筆」。top_k 34 只是完全沒有補位額度的起點。取代紀錄會持續累積，建議照這個條件改寫。`docs/agents/architecture.md` 的敘述沒有這個問題。

### NICE TO HAVE

- **NH-1**：`docs/API.md:79` 起的清單說明的是「meta 欄位，適用時才出現」，新增的「被取代的記憶先排除」並不是欄位，建議移成獨立段落。中文版 `docs/API.zh-TW.md:78` 仍寫「另有兩個欄位」，底下卻有三個項目，與英文版也不一致。
- **NH-2**：CHANGELOG 沒有提到對 `prune --stale-days` 的連帶影響。被取代的節點不再因 tree 或 hybrid 召回更新 `last_synced_at`，從沒被召回過的會較早符合 stale 條件。prune 規則本身沒有改，計畫也已記錄，建議在相容性段落補一句。
- **NH-3**：`src/core/index.ts:86` 對外匯出 `loadSupersededRefs`，但 repo 內沒有從這個入口使用它的程式，可以拿掉。

## 已查核維度

### 驗收與證據

把新測試檔放到 BASE 執行，結果為 pass 15、fail 11；HEAD 為 pass 26、fail 0。SCN-005、SCN-006、SCN-008 的期望值在 BASE 就通過，確實是改動前的輸出字面值，獨立於實作。

| 編號 | 結論 |
|---|---|
| SCN-001 | 通過。keyword、hybrid、vector 與 LIKE 路徑在 BASE 失敗、HEAD 通過 |
| SCN-002 | 通過。拿掉節點排除後測試會失敗 |
| SCN-003 | **未完全滿足**：筆記成立，非筆記 session 不成立（MF-1） |
| SCN-004 | 通過 |
| SCN-005 | 通過。真實資料比對見下 |
| SCN-006 | 通過。真實資料比對見下 |
| SCN-007 | 通過。`route_mode` 為 `vector`，`vector_hits` 為 1 |
| SCN-008 | 通過。涵蓋缺表與查詢拋錯；拿掉容錯後測試會失敗 |

### 真實資料比對（BASE 對 HEAD，皆用資料庫副本）

keyword、hybrid、tree 各 120 個查詢；vector 用真實 e5 索引，40 個查詢。

| 模式（top_k 5） | 少給的查詢 | 回得比改動前少 |
|---|---|---|
| keyword | 14 → 0 | 0 |
| hybrid | 13 → 0 | 0 |
| tree | 114 → 114（不在範圍） | 0 |
| vector | 6 → 0 | 0 |

- keyword、hybrid、tree 的數字與計畫所記完全相符。top_k 20 時，四種模式也沒有查詢變少。
- 帶 `include_superseded`，以及清掉所有取代標記後：四種模式的 id、順序、`route_mode`、`fallback_used`、`vector_hits`、`confidence` 全部相同。少數差異只在分數小數第三位，屬時間衰減。

### 相關失敗面
- **不變的三種情況**：沒有標記或帶 `include_superseded` 時不加 SQL 條件，helper 收到的筆數不變（實測 15）。helper 回得比要求多時，依程式碼判讀仍照舊全收，但沒有測試（SF-2）。
- **過濾組合**：project、scope、time_window 與排除條件同時使用，FTS、LIKE、tree、hybrid 都正確，SQL 參數順序無誤。
- **issue-34 補滿**：沿用同一次 helper 的候選，只執行一次。
- **top_k 邊界**：30 時要的筆數在 90～100；34 以上與改動前相同。
- **其他呼叫端**：HTTP、SDK、UI 搜尋（top_k 50）與 `wiki file-query` 都經過 `recall()`，同時生效。`setup` 的語意檢查使用沒有取代標記的隔離資料根，不受影響。
- **遙測**：欄位與寫入方式不變。`routeUtility` 的讀數斷點已寫進 CHANGELOG。
- **文件中 `vector_hits` 為 0 時 `route_mode` 為 `keyword`**：與程式一致。

### 需求、架構、安全、品質
- 核准 commit 86436f5 是 BASE；README 的 Scenario 在核准後沒有變動。
- 排除放在各路由截斷之前，helper、`brief`、prune 規則與 schema 都沒有改，也沒有新增依賴。ref 以單一 JSON 參數傳入，沒有拼接 SQL 的風險。
- 最後一道剔除是有意保留的防線。重複邏輯只有 SF-1 所述一處。
- 提交訊息沒有 AI 署名。

### 實際執行的命令
都在 `git archive` 匯出的副本執行，並清掉指定的環境變數；只有 vector 真實比對刻意設定 `LIBSQL_URL`，指向向量庫副本。
- `pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run release:docs-check`：通過。
- `pnpm run test:unit`：pass 112、fail 0。
- CI 五組共 32 支 `scripts/test-*.sh`：exit 全為 0。
- 15 項改壞測試，以及 MF-1、SF-1、SF-3 的重現腳本。

### 限制
- 沒有執行：`bash -n install.sh`、npm-install 組、release 組、Node 22.16.0 的 min-node-smoke，也沒有重跑 GitNexus。
- vector 真實比對第一次跑到一半時，同時執行的 `test-vector-recall.sh` 在同一份副本裝了 stub 依賴，後半段變成 `vector_unavailable`。該次作廢，上表是用乾淨副本重跑的結果。
- 沒有修改 worktree，也沒有寫入 `~/.memoria`；真實資料副本與比對輸出已刪除。

## 流程判定
RETURN TO execute-task

MF-1 讓已核准的 SCN-003 在非筆記類記憶上不成立。修正範圍小，修好後可依 `docs/agents/review-evidence.md`「增量覆審」處理。沒有需要使用者決策的項目。
