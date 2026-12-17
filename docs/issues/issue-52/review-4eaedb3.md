# 審查報告
- 範圍：完整交付範圍
- Reviewed BASE SHA：bd8d1ea45ca2c5742f785dff6af31a26aa302b49
- Reviewed HEAD SHA：4eaedb361506c6757c47b14c07bce1789be519b2
- Reviewed patch-id：bd2a2b005e2ede2658442cc7eadd47c0e4959ae1
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，沒有參與本 issue 的規劃與實作

審查日期：2026-12-17。

## 問題與風險
- MUST FIX：無。
- SHOULD FIX：無。
- NICE TO HAVE 1：SCN-004 的字面與實作分組不同（`docs/issues/issue-52/README.md:79` 列了 tag 組，實作沒有）。我查過程式：tag 產生的摘要一律是 `summary_type = 'release'`（`src/core/git/summary-pipeline.ts:293`、`:366`），而且 release 摘要只會從符合 `RELEASE_TAG_PATTERN` 的 tag 產生，`GitSummaryType` 也只有四種（`src/core/types.ts:859`）。所以就算另列 tag 組，內容也一定和 release 相同或永遠是空的，報告能給的資訊沒有少。依 acceptance.md「差異未改變條件、動作、結果或必要檢查：原核准有效」，我判定**不需要使用者決策**。多出來的 `git:unknown` 只在摘要被刪除時出現，屬於「其他」底下更細的分類。Timeline 已記錄這個差異。建議交付時用一句話告知使用者「tag 已併入 release」。也可以在 `## 待確認事項` 補一列已解決的說明，這屬於記帳區段，不會讓 PASS 失效。
- NICE TO HAVE 2：`hit_refs` 內容損壞時會被當成舊紀錄計算（`src/core/db/telemetry.ts:413`、`:471`）。例如 `'not json'` 或 `'{}'` 解析失敗會回 null，之後計入 `sample.legacy`，人讀輸出就寫成「舊紀錄（沒有命中組成）」。程式自己只寫合法 JSON，要手動改 DB 才會碰到，影響很低。可以考慮另計「無法解析」，或在 OPERATIONS 補一句說明。
- NICE TO HAVE 3：本機 UI 的 `searchMemories` 會把每個 project 各做一次 `top_k: 50` 的 recall（`src/core/memoria.ts:332`），每列寫入最多 50 筆 `hit_refs`，也會算進 `sample.recalls` 與各來源的 `returned`。有用率的分母是 `returned_scored`，UI 搜尋從來不會被回報，所以比率不受影響。受影響的只有「召回 N 次／回傳次數」這兩個原始計數。UI 搜尋算成一次召回是本 issue 之前就有的行為，本 issue 只多了 `returned` 的稀釋。建議在 OPERATIONS 的報告說明加一句，或之後另開 issue 記錄召回來自哪個入口。
- NICE TO HAVE 4（證據持久力，不是假綠燈）：`scripts/test-vector-recall.sh:377` 的期望值用 `relevance===undefined` 推導，和實作 `src/core/memoria.ts:904` 用的是同一個規則，這部分屬於同義反覆。不過下一行另外斷言 fixture 設計上已知的 C 是語意獨有、A 不是，這是獨立的真相來源，所以這次綠燈有效。另外，單元測試 `tests/recall-telemetry.test.ts` 的 SCN-001 是用字面值斷言，不受這個問題影響。
- NICE TO HAVE 5：`SPEC.md:18` 的 `stats` 旗標清單只列了 `--zero-utility`，沒有補 `--effectiveness`。project.md 的常青文件表沒有列 SPEC.md，所以不算缺漏。

## 已查核維度
- 驗收與證據（下列命令都由我在 scratchpad 另開的 detached worktree 執行，被測版本為 HEAD 4eaedb3。執行前已 unset `LIBSQL_URL MEMORIA_EMBED_PROVIDER MEMORIA_VECTOR_TIMEOUT_MS MEMORIA_VECTOR_RECALL_CMD MEMORIA_HOME MEMORIA_DB_PATH MEMORIA_SESSIONS_PATH MEMORIA_CONFIG_PATH`，並重跑 `pnpm install` 與 `pnpm run build`。worktree 用完已移除，issue worktree 的 `git status` 仍是乾淨的）：
  - 靜態檢查：`pnpm run check` 通過；`node dist/cli.mjs --help` exit 0；`pnpm run test:unit` 為 tests 86、pass 86、fail 0；`bash -n install.sh` exit 0；`pnpm run release:docs-check` 通過。
  - 新測試：`node --import tsx --test tests/recall-telemetry.test.ts tests/recall-effectiveness.test.ts` 為 13 pass、0 fail。
  - 腳本全部 exit 0：`test-migrations`、`test-cli-memory`、`test-vector-recall`、`test-smoke`、`test-http-api`、`test-utility-ranking`、`test-utility-shadow`、`test-memory-browser`、`test-ui-http`、`test-prune`、`test-mcp-e2e`、`test-pure-functions`、`test-memory-attributes`、`test-brief-scope`、`test-bootstrap`、`test-setup-onboarding`、`test-adapter-runtime`、`test-claude-code-adapter`、`test-codex-adapter`、`test-antigravity-adapter`、`test-repo-promotion`。
  - 紅燈重現：把 HEAD 的兩個測試檔複製到各中間提交的 worktree 執行。
    - BASE bd8d1ea：baseline 3 個 pass，其餘因欄位不存在而失敗。這證明 characterization 的期望值確實是變更前的實際輸出。
    - f7b4a30（只有 migration）：SCN-001 三個測試失敗；SCN-002 的「指名兩筆」「再回報覆寫」失敗；effectiveness 三個測試失敗，原因是 `recallEffectiveness is not a function`。合計 pass 5、fail 8。
    - 770468a：SCN-001 轉綠，pass 8、fail 5。
    - 7ef62da：SCN-002 轉綠，pass 10、fail 3。
    - 以上與實作計畫的紀錄一致，紅燈都來自目標行為缺少。
  - SCN-006 反證：在 HEAD 的原始碼拿掉 `logRecallTelemetry` 內層的 try/catch，這個測試失敗（`recall_id` 斷言 expected true、actual false），pass 9、fail 1，和計畫的說法相符。另外要說明：SCN-006 測試在 f7b4a30 也會通過，因為那時根本沒有寫入。它的有效性要靠這個反證支撐，不是靠紅燈。
  - SCN-001：`tests/recall-telemetry.test.ts` 的 SCN-001 區塊以字面值斷言 vector 召回依序寫出 `[note-SMOKE false, noteev-SQLITE true]`、keyword 召回全部為 false、零命中寫 `[]`。`scripts/test-vector-recall.sh` 經 HTTP 讀 DB 驗證。「回傳內容不變」由 baseline 測試佐證：同一份期望值在 BASE 與 HEAD 都通過。結論：覆蓋。
  - SCN-002：同一個測試檔的 SCN-002 區塊驗證指名兩筆、分數 0.9；沒帶 hits 時維持 NULL；再回報會覆寫，指名為空時清成 NULL。`memory_utility` 不變由 baseline 的 feedback 測試佐證（BASE 與 HEAD 相同）。CLI `feedback --hits` 對應到 core 的轉換沒有改動，`test-cli-memory.sh` 段落 R 經 CLI 間接驗證到 `with_outcome_hits`。結論：覆蓋。
  - SCN-003、SCN-004、SCN-005：`tests/recall-effectiveness.test.ts` 的 R1～R9 fixture，我逐列手算了 sample、semantic、sources、zero_utility、coverage，全部和字面值相符；期望值不是由報告程式重算的。測試涵蓋 skipped、超出期間、舊紀錄、reuse 回報、指名未回傳、摘要已刪除、同一則筆記兩半都被指名，以及 P3D 視窗。SCN-005 另有一組只有舊紀錄的 fixture，確認全部比率為 null。`test-cli-memory.sh` 段落 R 驗證人讀輸出的「資料不足」、沒有百分比、兩個旗標互斥、`--window 30` 會失敗。結論：覆蓋。
  - SCN-007：`test-migrations.sh` 用降級後再升級的 DB 驗證。我另外用**真正的 BASE 版 dist** 建立資料庫，內容是範例 session、一則筆記、一次召回並回報 0.8。用 HEAD 版開啟後：
    - 補上兩欄、migration 19 有紀錄，舊列的分數仍是 0.8，新欄位為 NULL。
    - BASE 與 HEAD 的 `stats --json` data 逐位元組相同（885 bytes），人讀的 `stats` 也相同。
    - 再用 BASE 版對升級後的 DB 執行 recall、feedback、stats，全部成功；BASE 新寫入的列在報告中正確計為舊紀錄。
    - 結論：覆蓋。
- 相關失敗面：
  - 損壞或型別錯誤的 `hit_refs`／`outcome_hits`（`'not json'`、`'{}'`、`[1,null,{"id":5}]`、分數為字串）：預期不崩潰、略過無效項目。我用探針實測：不會崩潰，無效項目被略過，損壞的 `hit_refs` 計入 legacy（見 NICE TO HAVE 2）。判定：可接受。
  - git 摘要 id 帶連字號（`gitdec-sum-x-y-3`）：探針實測正確歸到 `git:commit_range`，因為貪婪比對會取到最後一個 `-n`。判定：通過。
  - 同一次召回的 `hit_refs` 同時有 `note-q` 與 `noteev-q`、指名重複、指名未回傳的 id：探針實測合成一筆、只算一次、計入 `named_not_returned`。判定：通過。
  - explicit 回報但分數為 null：不計入 `explicit_scored`。探針與程式碼一致。判定：通過。
  - reuse 回報：`outcome_kind` 不是 explicit 的列被排除，測試的 R8 覆蓋。判定：通過。
  - skipped：報告排除 `route_mode = 'skipped'` 的列，R6 覆蓋；skipped 路徑寫入 `[]` 只多一句 UPDATE，不影響回傳。判定：通過。
  - 跨期間：R7 與 P3D 測試覆蓋。P3D 測試中 R3 剛好落在邊界，只有測試在同一毫秒內跑完才會誤計，實務上不會發生。判定：通過。
  - 空資料庫：探針實測全部比率為 null、計數為 0，`git:unknown` 不列出。判定：通過。
  - 資料庫不存在：`recallEffectiveness` 回 `Database not found`，CLI 會報錯。判定：符合既有慣例。
  - 極端視窗 `P999999999D`：回 `ok:false`、`Invalid time value`，CLI 報錯退出；既有的 `--zero-utility` 也是同樣的解析方式，不是本次引入的回歸。判定：可接受。
  - 寫入失敗：`hit_refs` 的寫入失敗由 SCN-006 的 trigger 測試加反證覆蓋；`outcome_hits` 的寫入有自己的 try/catch，失敗不影響 `utility_score` 與 `memory_utility`。這部分只讀程式碼確認，沒有故障注入測試。判定：可接受。
  - 舊版 runtime 讀寫新 DB：舊 runner 不認得 migration id 19 也只會略過；INSERT 有明列欄位名稱，所以沒問題。上面已實測。判定：通過。
  - `/v1/telemetry/recall` 與 `/v1/stats` 的回應：SELECT 明列欄位、沒有使用 `SELECT *`，`queryStats` 沒有改動，`test-http-api` 通過。判定：不變。
- 需求、架構、安全、品質：
  - README 列為不可觸及的 `src/core/recall-vector.ts`、`src/core/db/git-promote.ts`、`skills/` 都沒有變動。
  - `package.json` 沒有改，沒有新增依賴；CLI 命令名不變，只多一個旗標；沒有新增 HTTP 端點。
  - 兩個 barrel 各多一行匯出，README 的涉及檔案沒有列，但計畫已揭露，屬於必要的接線。
  - migration 只加可為 NULL 的欄位，寫法與 migration 16 相同。
  - recall 路徑只多一句 UPDATE，和 `query_text` 一樣用獨立語句，不改回傳內容。
  - 隱私：`hit_refs` 只存記憶 id（內容指紋），不存查詢文字，不違反「預設只存 hash」的立場。
  - 文件：`docs/CLI.md`、`docs/CLI.zh-TW.md`、`docs/OPERATIONS.md`、`docs/agents/architecture.md`、`AGENTS.md`、`CHANGELOG.md` 的描述和實作逐項對得上，包括互斥、資料不足、只計 explicit、筆記合成一筆、舊版 runtime 相容、沒有 HTTP 端點。
  - 跨步驟重複：`P<n>D` 的驗證與解析在 CLI、`queryRecallTelemetry`、`queryRecallEffectiveness` 各有一份，沿用既有 `--zero-utility` 的模式，抽成共用函式的收益很小，不列為問題。
  - 過度設計：`listed()` 只在有資料時列出 `git:unknown`，`tally`／`bump` 很小，不算過度。
- 豁免、待確認與限制：
  - 沒有 Gate 豁免。TBD-2、TBD-3 為待確認，不影響本次交付的 Scenario。
  - 限制一：沒有執行 wiki 組與 repo 組的其餘腳本，只跑了 `test-repo-promotion`。本 issue 沒有改 wiki 與 git 掃描程式。
  - 限制二：沒有重跑 GitNexus impact 與 detect_changes。我改以完整 diff 核對變更範圍。
  - 限制三：沒有用 local embedding 實測語意召回，只用 stub 或假 helper。
  - 限制四：理論邊界未能重現。若某則筆記被保留下來的那一半只有語意索引找到，而另一半其實被關鍵字找到，報告會把這則筆記計為語意獨有。我用兩種查詢嘗試構造這個情況都沒有重現，因為關鍵字通常兩半都找得到，而融合時會保留帶 relevance 的那一列。所以只在此揭露，不列為問題。
  - 我讀了 `docs/agents/review-evidence.md`、`docs/agents/verification.md`、`docs/agents/acceptance.md`、`docs/agents/project.md`；`docs/agents/architecture.md` 只讀了本次 diff 相關的 UFL 段，`docs/AGENTS.md` 只查了狀態值與流程契約版本（2.8）的段落。
  - 核准基線：README 的 `**核准 commit**` 已回填為 bd8d1ea。對 bd8d1ea 的差異只在記帳欄位（核准 commit、Timeline、狀態），Gherkin 沒有修改。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
