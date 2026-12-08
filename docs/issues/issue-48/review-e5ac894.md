# 審查報告
- 範圍：完整交付範圍（`git diff 49e62d9..e5ac894`，3 個提交：8d01b0b、8ebf411、e5ac894；TARGET main，分支 issue-48-vector-exact-scan；首次審查）
- Reviewed BASE SHA：49e62d9b626e78540cdbb148843154d9c88fa18d
- Reviewed HEAD SHA：e5ac894c3a2d813960365eb9f34dd5c3aa44fd69
- Reviewed patch-id：787bcb9ca94cfd09c5fd4971463b4cd682bb20e2
- 獨立 reviewer：Claude subagent（general-purpose），不是實作者
- 核准基線：`**核准 commit**` 已回填為 8ebf411；以 acceptance.md 的推導命令（`git log -1 -G '^…\*\*核准來源\*\*…' e5ac894 -- docs/issues/issue-48/README.md`）得到的也是 8ebf411，兩者一致

## 問題與風險

### MUST FIX
無

### SHOULD FIX

- **S-1 recall helper 的 busy timeout 已沒有測試守住，測試註解卻說它還在**：`scripts/test-vector-recall.sh:242-253`
  - 註解寫「the case stays as the rollback-journal guard for the busy timeout」。但 `$VECDB` 在這段之前已經由新版 ingest 建立，所以是 WAL。WAL 下讀取不會被 `BEGIN EXCLUSIVE` 擋住，這段不論 helper 有沒有 busy timeout 都會通過。
  - 實測 mutation：在 scratch 複本把 `vector-recall.mjs` 的 `timeout: BUSY_TIMEOUT_MS` 拿掉，持有 700 毫秒 `BEGIN EXCLUSIVE`。新版 ingest 建的 WAL 庫上 recall 照樣成功；改動前 ingest 建的 rollback 庫上回 `SQLITE_BUSY`。
  - SCN-005 那段也跑在 WAL 上，所以整支腳本已沒有任何案例會因為拿掉 recall 的 busy timeout 而失敗。
  - busy timeout 仍有用處，用在兩種情況：一是還在 rollback 模式的舊庫，在下一次 ingest 執行 pragma 取得 exclusive lock 的瞬間；二是 pragma 沒切成功的庫。
  - 影響：守門在大家以為還在的時候已經消失了。這屬於證據持久力的問題，不影響任何 SCN 的判定。
  - 建議二擇一：
    - 這段改在 rollback 庫上跑：另建一個庫，或先用 `journal_mode48 "$VECDB" delete` 切回去，跑完再 ingest 回 WAL，讓它真的守住 busy timeout。
    - 或照實改註解，寫明 WAL 下這段只驗證「不被擋」，並刪掉宣稱守住 busy timeout 的那句。
- **S-2 `docs/OPERATIONS.md` 對 ingest 的說明已經過時**：`docs/OPERATIONS.md:383-385`
  - 原文仍寫「a local store uses a rollback journal, so one transaction around a large write would lock semantic recall out for its whole length」。issue-48 之後本機庫是 WAL，這句已不成立。
  - project.md「常青文件更新責任」規定維運程序（ingest）的變更要更新 `docs/OPERATIONS.md`，這次只改了 helper README、architecture.md 與 CHANGELOG。
  - 建議：
    - 照 ingest 程式註解的新理由改寫：逐列 commit 現在是為了遠端庫，以及尚未切換的舊庫。
    - 同處補一句：備份或複製時要連同 `-wal`／`-shm` 一起，或在沒有 ingest 時做；`## Backup` 的 `tar` 整個目錄已經包含這兩個檔。

### NICE TO HAVE

- **N-1 helper 內兩處註解還停在 rollback 的前提**：
  - `skills/memoria-vector/vector-recall.mjs:19`：「An ingest takes the exclusive lock at every commit」現在只對 rollback 庫與遠端成立。
  - `skills/memoria-vector/vector-ingest.mjs:92-93`：「a store an older release wrote stays in rollback mode until this ingest's pragma above runs」。在這個寫入迴圈執行時，同一個程序已經跑過 pragma，所以這句不是逐列 commit 的理由，容易誤導。
  - 建議：
    - 兩處改成「WAL 庫不會被擋；rollback 舊庫與遠端仍需要」。
    - ingest 的理由只留遠端庫與 pragma 沒切成功的情況。
- **N-2 helper README 說「every run」與程式不完全一致**：`skills/memoria-vector/README.md:63` 寫 `file:` 庫「is switched to WAL on every run」。
  - 但 `vector-ingest.mjs:45` 在 payload 沒有可嵌入的 entity 時會提早結束，不會執行 pragma。實測空 payload 跑完後，rollback 舊庫仍是 `delete`。
  - SCN-005 要求的「沒有新列要寫」指的是 entity 都未變更的情況，那時 pragma 會執行，測試也覆蓋了，所以不影響驗收。
  - 建議把文件寫成「every run that has entities to check」，或把 pragma 移到提早結束之前。只改文件比較省事。
- **N-3 遠端 libSQL 的行為沒有寫進文件**：
  - 門檻判斷對遠端庫同樣生效：每次 recall 多一次 `COUNT(*)` 來回，10000 列以下改成精確掃描。
  - 延遲數據都是在本機 `file:` 量的。遠端（例如 `skills/memoria-memory-sync/references/REFERENCE.md:204` 提到的 Turso 網址）要多付一次網路往返；若服務依讀取列數計費，每次查詢會讀到全部列。
  - 這不影響正確性，4 秒預算也夠。建議在 helper README 的 `MEMORIA_VECTOR_EXACT_MAX_ROWS` 段補一句「遠端庫同樣適用，數據是本機量測」，需要時可以把門檻調到 0。
- **N-4 issue 文件的小缺口**：
  - `docs/issues/issue-48/README.md:137` 的 `**風險**` 仍寫「ingest 期間失敗的根因未知」，根因已在 TBD-2 查明。
  - `docs/issues/issue-48/implementation-plan.md:128-133` 的測試策略表少了 SCN-005 這一列（步驟 4 有證據，所以只是表格漏列）。
  - 兩者都屬於凍結內容，審查後修改會讓 PASS 失效。建議下次有程式修正（例如 S-1、S-2）時一起修，或記在待確認事項。

## 已查核維度

### 驗收與證據

| SCN | 證據位置 | 結論 |
|---|---|---|
| SCN-001 小庫每次回同樣 4 列 | `scripts/test-vector-recall.sh:146-175`（12 次建庫 × 10 次查詢，比對名稱與順序，並斷言 `search=exact`）；計畫步驟 2 記有紅燈（舊 helper 拿掉 `search` 斷言後 3 輪都失敗，整則 note-x1 消失） | 有效。reviewer 用 `probe/small-store.mjs` 以 stub 建 16 次庫，近似索引有 2 次跳動（`2224224422`、`4442222224`），精確掃描 160 次查詢全部回 4 列，不穩定確實存在，也確實被消除。本機兩輪（tmpfs 與 ext4）都通過 |
| SCN-002 vector_hits 不靠重建 | `build_full_index35`（`scripts/test-vector-recall.sh:895-906`）改成只建一次、前提不符就失敗；issue-35 SCN-001／002／006 與補位案例沿用；計畫步驟 3 的對照組（舊 helper 第 1 輪就重現 (a) 型）、本機連跑 20 次、CI | 有效。重試迴圈確實刪除了，腳本內已沒有其他重建重試 |
| SCN-003 超過門檻走索引，索引壞了退回 | `scripts/test-vector-recall.sh:177-202`：門檻 3 走 `index`，4、`abc`、`-1` 走 `exact`；DROP INDEX 後門檻 0 回 `exact` 與 4 列；計畫記有 `>`→`>=` 的 mutation 紅燈 | 有效。「回傳的列與改動前相同」以程式碼查核：索引查詢的 SQL 與改動前逐字相同。reviewer 另建 10000 與 10001 列的真實庫實測，邊界正確（10000 為 `exact`、10001 為 `index`），libSQL 的 `COUNT(*)` 在有向量索引時仍回正確列數（約 0.2 毫秒），整支 helper 冷啟動約 80 毫秒 |
| SCN-004 失敗時列出結束碼與 stderr | `scripts/test-vector-recall.sh:300-323`；計畫步驟 4 的紅燈與綠燈（busy timeout 設 0）；CI run 48009009410 第 6 次（job 147288827036）的 log 實際印出 `recall 67: exit 1` 與 `LibsqlError: SQLITE_BUSY` | 有效，CI log 已由 reviewer 直接取回核對 |
| SCN-005 寫入交易期間 recall 不失敗；舊庫下一次 ingest 也切換 | `scripts/test-vector-recall.sh:255-285`（斷言模式為 `wal`、3 秒 `BEGIN EXCLUSIVE` 期間 recall 成功且交易仍未結束、切回 `delete` 後跑一次沒有新列的 ingest 又回到 `wal`）；CI run 48029401630 的 http-mcp 10/10 通過 | 有效。reviewer 在 scratch 以改動前與改動後的 ingest 各建一個庫，持有 3 秒 exclusive：舊庫 recall 回 `SQLITE_BUSY`，新庫成功。本機實測回應 91／69 毫秒。HEAD e5ac894 的 CI（run 48033892960）也全綠 |

### 相關失敗面

| 輸入或狀態 | 預期 | 覆蓋 | 結論 |
|---|---|---|---|
| 門檻邊界（列數 = 門檻） | 精確掃描 | 測試門檻 4 對 4 列；reviewer 實測 10000／10001 | 通過 |
| 無效環境變數（`abc`、`-1`、空字串） | 用預設值 | 測試涵蓋 `abc`、`-1`；空字串會被 `raw &&` 擋下 | 通過。`1e3`、`0x10` 這類 `Number()` 會接受的寫法也會被當成整數，屬於調校用變數，無實害 |
| 門檻 0 | 有列就走索引 | DROP INDEX 案例 | 通過 |
| 索引不存在或查詢拋錯 | 退回精確掃描 | DROP INDEX 案例（這次新補的） | 通過 |
| 遠端 `LIBSQL_URL` | 不執行 pragma；`COUNT` 加上精確掃描 | 程式碼查核（`url.startsWith('file:')`）；沒有遠端測試 | 正確性沒問題；成本與延遲見 N-3 |
| 既有 rollback 庫 | 下一次 ingest 切成 WAL | SCN-005 測試 | 通過；空 payload 不會切換（N-2） |
| 空庫：setup 初始化（`src/cli/setup-plan.ts:400` 起，用 `createClient` 建表） | 建表時保持 rollback 模式，第一次真正 ingest 時切換 | `test-setup-onboarding` 本機通過 | 通過。初始化時沒有寫入競爭，無影響 |
| doctor 或 remember 讀 coverage（node:sqlite 以唯讀開 WAL 庫，`src/core/recall-vector.ts:141`） | 讀得到筆數 | `test-vector-recall.sh` 的 doctor 段落跑在 WAL 庫上；reviewer 另測：libSQL 連線持有未 checkpoint 的 WAL 時，node:sqlite 唯讀 `COUNT(*) NOT INDEXED` 回 50（正確） | 通過 |
| core 解析 helper 輸出（`src/core/recall-vector.ts:271`） | 多出的 `search` 欄位被忽略 | 程式碼查核：只讀 `hits` | 通過；4 秒逾時預算不受影響（helper 約 80 毫秒） |
| 備份與只刪 `vectors.db` 重建 | WAL 殘檔不污染新庫 | reviewer 實測：ingest 正常結束後 `-wal`／`-shm` 會被清掉；行程被 kill 後殘留 `-wal`，這時只刪 `vectors.db` 再開新庫，SQLite 因新檔大小為 0 而忽略殘留的 WAL，不會讓舊資料復活 | 無風險；複製備份的注意事項已寫進 helper README 與 CHANGELOG，OPERATIONS 未同步（S-2） |
| 網路檔案系統 | 不支援 WAL | 只有文件說明 | TBD-2 已由使用者接受為代價 |
| 測試不穩：SCN-003 在 4 列庫上走索引 | 結果可能跳動 | 斷言只要求非空子集且依距離排序，不要求 4 列 | 不會不穩（觀察到的跳動是 2 或 4 列，從未出現 0） |
| 測試不穩：SCN-005 的 3 秒持有 vs CI 慢機 | recall 在 3 秒內完成 | 本機 69～91 毫秒，CI 20 次通過 | 餘裕很大 |
| `date +%s%3N` 在 macOS 不可用 | — | `test-vector-recall.sh` 只在 ubuntu 的 http-mcp job 跑；其他腳本（`test-repo-edge.sh`、`test-cli-memory.sh`）早已用 `%N` | 沿用既有慣例，不列問題 |
| 大量 ingest 段落改到 WAL 下 | 仍有意義 | 現在等於 SCN-005 在真實 ingest 下的回歸；issue-31 M-1（單一大交易）對本機庫已無害，這段不再守它 | 屬於限制，見下 |

### 需求、架構、安全、品質

- **需求**：
  - 概述的「不做」都有遵守：`src/core/recall-vector.ts` 未改動；schema 不變；RRF、envelope、embedding 都沒動；ingest 仍逐列 commit；遠端庫不動。
  - 新增的環境變數與 `search` 欄位都來自 TBD-1 的核准。
- **架構**：
  - 變更限在 `skills/memoria-vector/` helper 內，沒有新增依賴。
  - CLI 與 HTTP 的契約不變。
  - architecture.md 的描述與程式碼相符。
- **安全**：沒有新的輸入面。環境變數只影響要走哪條路徑；pragma 只對 `file:` 執行。
- **品質（跨 Task 重複與過度設計）**：
  - helper 的改動很精簡，分支結構清楚，兩條查詢路徑共用同一段精確掃描。
  - 測試裡建立 `createClient` 的樣板重複 3 次（`journal_mode48`、DROP INDEX、`hold_vector_lock`）。這是腳本原本就有的寫法，不列問題。
  - 沒有看到過度設計。
- **文件**：
  - CHANGELOG、helper README、architecture.md 的數字（10000、1.4／11.9 毫秒、e5 在 12 次建庫中有 2 次）都與計畫步驟 1 的實測一致。
  - 偏差見 S-2、N-1～N-3。
- **流程文件**：
  - README 結構齊全。原本的 `## 現況`（調查內容）在 e5ac894 改名為 `## 調查結果`，另建符合 document-types.md 的 `## 現況` 外部狀態表。表格位在 `## 概述` 與 `## 調查結果` 之後，查證命令裡沒有 `|` 或 `<`。
  - `**現行 review**` 尚未建立，由保存本報告的提交加上。
  - Timeline 記有核准、TBD-1、規格修訂與舊基線 49e62d9。
  - `**狀態**: 審查中` 是合法的狀態值。
  - 核准紀錄寫成單行「全部 Scenario 於 2026-12-08 核准」，SCN-001～005 都出現在兩句核准來源中。
  - 規格修訂的查核：`git diff 49e62d9 8ebf411` 的變動是新增 SCN-005、改寫「不做」、更新 TBD 與 Timeline，SCN-001～004 的內容沒變；`git diff 8ebf411 e5ac894 -- README.md` 只動到記帳區段（`## 現況`、核准 commit、狀態）與章節改名，Gherkin 沒有變動。核准有效。
- **reviewer 實跑**（2026-12-08，本機 Node 22，已清除 profile 帶入的環境變數）：
  - `bash scripts/test-vector-recall.sh` 跑兩次（TMPDIR 分別在 tmpfs 與 ext4），兩次都 exit 0；ext4 那次大量 ingest 段落 181 次 recall、0 次失敗。
  - `bash scripts/test-setup-onboarding.sh` 通過。
  - `pnpm run check` 通過。
  - `bash -n scripts/test-vector-recall.sh` 通過。
  - `pnpm run release:docs-check` 通過。
- **CI**：
  - run 48009009410（8d01b0b）：http-mcp 10 次中第 6 次失敗，正是要診斷的 (c)。
  - run 48029401630（8ebf411）：http-mcp 10 次全部通過。
  - run 48033892960（e5ac894）：全綠。

### 豁免、待確認與限制

- 沒有 Gate 豁免；TBD-1、TBD-2 都已解決。
- 限制：
  - 遠端 libSQL 路徑沒有測試（CI 沒有遠端庫）。
  - 門檻的延遲數據是在本機、長連線、隨機向量下量的。helper 每次都另起新程序，實測 10000 列時整支約 80 毫秒，結論不變。
  - WAL 在網路檔案系統上的風險已由使用者接受。
  - issue-31 M-1（ingest 包成單一大交易）對本機 WAL 庫已無害，測試不再守它；對遠端庫一直沒有測試。
- reviewer 沒有重跑計畫記載的 IO 壓力實驗（1041／466、9872／0），改以上述 scratch 的 mutation 與 CI log 抽查。

## 流程判定

PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
