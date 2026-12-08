# 審查報告
- 範圍：完整交付範圍，以增量覆審完成（本輪只查核增量 `e5ac894..af3f71d`；TARGET main，分支 issue-48-vector-exact-scan）
- Reviewed BASE SHA：49e62d9b626e78540cdbb148843154d9c88fa18d
- Reviewed HEAD SHA：af3f71d363ad6b6895817326fa1015869d5730c2
- Reviewed patch-id：a43e2b8f5ab821dadfdb7d1b095e967115f82c1e（`git diff 49e62d9..af3f71d | git patch-id --stable`）；增量 `git diff e5ac894..af3f71d` 的 patch-id 為 fe41f933c5a72104c720e7c18ae1e2ffa4819782，僅供對照
- 獨立 reviewer：Claude subagent（general-purpose），不是實作者，也沒有參與上一份報告
- 增量覆審：上一份報告 [review-e5ac894.md](./review-e5ac894.md)（PASS，BASE 49e62d9..HEAD e5ac894，完整範圍）；增量範圍 `e5ac894..af3f71d`（8119043 保存上一份報告，af3f71d 修正）。這次增量只處理上一份 PASS 的建議，使用者選擇六項全修（README TBD-3），依流程契約 2.8 查核
  - 條件 1：e5ac894 是 af3f71d 的祖先，中間沒有 merge 提交，沒有改寫歷史。`verify-artifact.py --reviewed e5ac894 --head 8119043` 判定 8119043 只有記帳變更
  - 條件 2：`git fetch origin main` 之後，origin/main 仍是 49e62d9，與 af3f71d 的 merge-base 也是 49e62d9
  - 條件 3：協調者已交付上一份報告與增量範圍
  - Reviewed BASE 依 review-evidence.md「增量覆審」記原 BASE 49e62d9，patch-id 也依 `49e62d9..af3f71d` 計算，因此本報告可以當完整範圍的證據。只記 e5ac894 當 BASE 的話，依同節規定會被歸為局部審查

## 問題與風險

### MUST FIX
無

### SHOULD FIX
無

### NICE TO HAVE

- **N-5 新寫的三處把遠端庫說成 rollback journal，測試註解還說遠端靠 recall 的 busy timeout**（本輪增量引入）
  - 位置：
    - `docs/OPERATIONS.md:387-388`：「a store still in rollback-journal mode (a remote one)」
    - `skills/memoria-vector/vector-recall.mjs:19`：「Under a rollback journal (a remote store, or …)」
    - `scripts/test-vector-recall.sh:255-257`：「a remote store, or a local one no ingest has switched yet, still depends on the recall's busy timeout」
  - 問題：遠端庫的 journal mode 不由 helper 決定，不一定是 rollback journal（libSQL 伺服器端一般是 WAL）。同一段 `vector-recall.mjs:19-22` 的最後一句也寫了「Remote clients ignore it」，所以遠端庫根本不靠 recall 的 busy timeout，測試註解和這句互相矛盾。
  - 對照：`vector-ingest.mjs:93` 的寫法「a remote store, which keeps its own journal mode」是正確的。
  - 影響：只是註解與維運文件的說法不準，程式行為與測試斷言都正確。
  - 建議：三處都比照 ingest 的寫法。遠端改寫成「journal mode 由伺服器決定」；busy timeout 只說它守住的是本機還沒切換的庫，也就是 pragma 沒切成功的庫、setup 建出還沒 ingest 過的庫，以及仍在跑舊版 helper 的寫入者。
- **N-6 計畫步驟 4 新插入的區塊把 8ebf411 的 CI 證據收到了自己底下**：`docs/issues/issue-48/implementation-plan.md:116-120`
  - 「review-e5ac894 修正」區塊插在「回歸」與「CI（草稿 PR #3，run 48029401630，head 8ebf411）」兩項之間，兩者縮排相同。插入後，那行 CI 在 Markdown 裡成了「review-e5ac894 修正」的子項，讀起來像是這次修正的 CI 結果。
  - 建議：把修正區塊移到 CI 那行之後；af3f71d 的 CI 結果（run 48061442436）另外記一行。
  - 計畫屬凍結內容，PASS 之後改動會讓 PASS 失效。依上一份報告 N-4 的做法，等下次有程式修正時一起改，或記在待確認事項。

## 已查核維度

### 上一份報告建議的修正確認

| 建議 | 修正位置 | 查核 | 結論 |
|---|---|---|---|
| S-1 busy timeout 沒有測試守住 | `scripts/test-vector-recall.sh:244-267`：`journal_mode48` 移到這段之前；先 `journal_mode48 "$VECDB" delete` 並斷言回傳 `delete`，再持有 700 毫秒的 `BEGIN EXCLUSIVE`；echo 改成「answered after the lock was released」 | reviewer 在 scratch 複本（`mktemp`，helper 的 `node_modules` 用 symlink）做 mutation，同一個庫、同樣持有 700 毫秒 `BEGIN EXCLUSIVE`：<br>• `timeout: 0` 的 helper：rollback 庫回 `SQLITE_BUSY: database is locked`，WAL 庫成功<br>• 原 helper：rollback 庫與 WAL 庫都成功<br>所以這段在 rollback 庫上確實守住 busy timeout，也印證 e5ac894 時（WAL 庫）守不住。實作者自報的 mutation 紅燈與此一致。`hold_vector_lock` 等到 marker 檔出現才返回，鎖確實先拿到；切回 `delete` 之前，前一段的持鎖程序已經 `wait` 結束 | 已修好 |
| S-1 附帶：SCN-005 是否仍完整 | `scripts/test-vector-recall.sh:273-289`：<br>1. 先切回 `delete`<br>2. 跑一次 ingest，斷言 `ok` 且 `embedded=0`（前提：沒有新列）<br>3. 斷言 `wal`<br>4. 持有 3 秒 `BEGIN EXCLUSIVE`，期間 recall 必須成功，並斷言回應時交易仍未結束 | SCN-005 的兩個條件都還在：<br>• 舊庫在下一次沒有新列的 ingest 時切換：由步驟 1～3 證明。拿掉 pragma，`wal` 斷言就會失敗<br>• 寫入交易期間 recall 不失敗：由步驟 4 證明<br>順序和 e5ac894 不同（先切換再持鎖），但仍覆蓋同樣的行為，而且不再依賴前一段留下的狀態。這一段結束時庫是 WAL，與 e5ac894 時相同，後續的 doctor、server recall 段落拿到的狀態不變 | 有效 |
| S-2 OPERATIONS 過時 | `docs/OPERATIONS.md:381-389` | 改寫成 WAL 的實況，補上舊庫在下一次 ingest 時切換，以及備份要連同 `-wal`／`-shm`，或在沒有 ingest 時進行，與 helper README、CHANGELOG 一致。遠端那一句的括號說明不準，見 N-5 | 已修好（附 N-5） |
| N-1 helper 註解 | `vector-recall.mjs:19-22`、`vector-ingest.mjs:92-93` | 只改了註解（diff 中沒有任何程式行變動）。ingest 的理由已改成遠端庫，正確。recall 那句「a local one no ingest has switched to WAL yet」正確，「a remote store」不準，見 N-5 | 已修好（附 N-5） |
| N-2 README 寫「every run」 | `skills/memoria-vector/README.md:63` | 改成「every run that has an entity to embed, even when none of them changed」，並註明沒有可嵌入 entity 的 payload 會在開庫前結束。這與 `vector-ingest.mjs:45-48`（`entities.length === 0` 時提前 `exit`）及 pragma 的位置（`:65`）相符 | 已修好 |
| N-3 遠端行為沒有寫進文件 | `skills/memoria-vector/README.md:75` | 「每次查詢多一次 `COUNT` 來回、門檻以下的庫在伺服器端整個掃描、延遲數據是本機量的」與 `vector-recall.mjs:64-90` 相符：`COUNT(*)` 每次都會執行，`stored > exactScanMaxRows` 才走索引 | 已修好 |
| N-4 風險欄、測試策略表 | README `**風險**`、`implementation-plan.md:138` | 風險欄改成「根因原本未知，已查明並修正（TBD-2）」。測試策略表補上 SCN-005 一列，內容與現行測試段落一致 | 已修好 |

### 增量內每個變動檔案

| 檔案 | 結論 |
|---|---|
| `scripts/test-vector-recall.sh` | 正確。`journal_mode48` 移到第一次使用之前，函式本體沒變。兩段各自從 `delete` 開始，SCN-005 開頭的切換在 S-1 之後雖然多餘，但寫明是為了不依賴前一段。大量 ingest 段落用另一個庫（`$VECBIG`），不受影響。`bash -n` 通過 |
| `skills/memoria-vector/vector-recall.mjs`、`vector-ingest.mjs` | 只改註解，執行邏輯與 e5ac894 逐字相同。註解的問題見 N-5 |
| `skills/memoria-vector/README.md` | N-2、N-3 的說法與程式相符 |
| `docs/OPERATIONS.md` | 見 S-2、N-5。「A store written by an older release switches on its next ingest」沒有寫出空 payload 的例外。空 payload 代表根本沒有可嵌入的記憶，這種情況不切換也沒有實害，不列問題 |
| `docs/issues/issue-48/README.md` | 8119043 是記帳提交（verify-artifact OK）。af3f71d 新增 TBD-3（已解決，記了使用者回覆與六項的處理方式）、Timeline 兩列，並改了風險欄。這些都在受審的修正提交裡，符合增量覆審的範圍。`**狀態**: 審查中` 合法；`**現行 review**` 仍指向 review-e5ac894.md，由保存本報告的提交更新。`## 現況` 的 CI 列仍記 e5ac894 的 run，屬記帳區段，可以在保存報告時更新 |
| `docs/issues/issue-48/implementation-plan.md` | 修正證據寫在步驟 4、步驟 5 與測試策略表，內容與實際一致。插入的位置見 N-6 |
| `docs/issues/issue-48/review-e5ac894.md` | 新增上一份報告，內容與 e5ac894 時的審查一致，沒有改動 |

### 上一份報告結論的沿用判斷

- SCN-001～SCN-004：helper 的程式行沒有變動，相關測試段落（`:146-202`、大量 ingest 段落、`build_full_index35`）也沒有改動，結論沿用。
- SCN-005：證據位置改成 `scripts/test-vector-recall.sh:273-289`，已在上表重新查核，結論有效。
- 相關失敗面中，「既有 rollback 庫」與「doctor 讀 WAL 庫」兩項的前提受這次段落順序的影響，因此重新查核：SCN-005 結束時庫仍是 WAL，doctor 段落拿到的狀態與 e5ac894 時相同，結論沿用。
- 需求、架構、安全：增量沒有新的程式行為，也沒有新的輸入面，結論沿用。

### reviewer 實跑（2026-12-08，本機 Node 22，TMPDIR 在 tmpfs）

- `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u NODE_OPTIONS bash scripts/test-vector-recall.sh`：exit 0。
  - `recall waits out the exclusive lock of a commit` → `recall answered after the lock was released`
  - SCN-005 → `a rollback-journal store switches to WAL on an ingest with nothing new; recall answered in 71 ms during a 3 s write transaction`
  - 大量 ingest 段落：118 次 recall，0 次失敗
- `pnpm run check`：exit 0。
- `bash -n scripts/test-vector-recall.sh`：通過。
- `pnpm run release:docs-check`：通過（v1.41.2）。
- S-1 的 mutation 實驗見上表。
- CI run 48061442436（head af3f71d）：全綠（completed/success），其中包含跑 `test-vector-recall.sh` 的 E2E (http-mcp)。

### 限制（本輪新增）

- 這次修正沒有重跑 http-mcp 重複 10 次的壓力驗證。增量的程式行只有註解，測試段落的改動也只在持鎖前切換 journal mode，所以沿用 run 48029401630 的結果。

其餘沿用 review-e5ac894.md。

## 流程判定

PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
