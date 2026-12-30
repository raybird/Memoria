# Handover — Memoria 開發現況

- 建立：2026-07-03
- 用途：跨 session 接續。讀完這份就能無縫接手,不必回溯對話。
- 維護：這是**活文件**,每次告一段落更新「當前狀態」與「下一步」兩節即可。

---

## 0. TL;DR（30 秒版）

> 2026-12-29 當前狀態

- **已發布版本**：[`v3.2.0`](https://github.com/raybird/Memoria/releases/tag/v3.2.0)（2026-12-29，minor）；[Release workflow](https://github.com/raybird/Memoria/actions/runs/52487092618) 第 3 次執行成功，前兩次是 GitHub 的 macOS 機器不足，打包工作排隊 15 分鐘沒分到機器就被取消。四平台安裝包與各自的 `.sha256`、`install.sh` 已上傳，雜湊都相符，安裝包裡的 `cli.mjs` 與 npm 版完全相同，交付一致性檢查對下載回來的安裝包通過，npm `latest` 為 3.2.0，registry 確認由 trusted publisher（GitHub Actions OIDC）發布並帶 SLSA provenance。發版提交 `1376ff2`。前一版為 [`v3.1.1`](https://github.com/raybird/Memoria/releases/tag/v3.1.1)（2026-12-18），[Release workflow](https://github.com/raybird/Memoria/actions/runs/50250211230) 成功，npm 由 trusted publisher 發布並帶 provenance，發版提交 `2db8bbd`。
- **交付內容**：issue-54（`docs/issues/issue-54/`）與依賴升級。issue-54：記憶不能再取代自己，改回先前的決定時會恢復它，不再兩則一起消失；`mark` 新增 `--superseded-by` 與 `--clear-superseded`，既有記憶之間可以補標與撤銷取代；`remember` 寫入後用字面比對列出最多 3 則同專案、可能過時的現行記憶與可照著執行的指令，不自動標記；召回的 hit 帶 `supersedes_count`，新命令 `memoria history <ref>` 由新到舊列出整條演變與理由。依賴：`commander` 15、`esbuild` 0.28.2、GitHub Actions v7，`@types/node` 對齊最低支援的 Node 22。
- **使用入口與升級注意**：`npm i -g @raybird.chen/memoria@3.2.0` 後重跑 `memoria setup`（部署的 skill 內容有更新，說明新的指令）。沒有 migration，helper 的 lockfile 沒變，不必重跑 `setup --vector`（從 3.1.0 以前升級的除外，見 §2 的 v3.1.1 列）。記錄取代時會清掉被取代記憶原有的說明文字，包含先前 `mark --note` 寫的，撤銷也救不回來。舊版已經因為取代自己或互相取代而隱藏的記憶不會自動恢復，用 `memoria history <ref>` 查看並照它印出的指令處理。從 2.x 直接升級時，另看 §2 的 v3.0.0 列。
- **下游**：`downstream-http-sidecar` 目前固定在 2.0.0。升到 3.0.0 時，它的 memoria 服務要設 `MEMORIA_HOST=0.0.0.0`，否則其他容器連不上；它送 JSON（`application/json`）且不帶 `Origin`，以服務名稱連入 `0.0.0.0` 綁定時不做 Host 檢查，所以不受 issue-51 影響（2026-12-11 協調者唯讀檢視其原始碼的結果）。`downstream-cli-container` 是否使用 `serve`、3.0.0 對它有沒有影響，未確認。
- **下一步**：`release.sh publish` 等到 workflow 失敗時一律要求改發新版本；若失敗原因只是沒分到機器（annotation 為 `The job was not acquired by Runner`）而且還沒發布任何東西，用 `gh run rerun <run id> --failed` 重跑同一個 tag 即可，再 `source scripts/release.sh` 執行 `verify_shipped <版本> <tag>` 補做發布後檢查；腳本的訊息尚未區分這種情況。issue-54 留下的已知限制：提示只比對用詞，換句話說而沒有共同用詞的改寫不會被提示；`docs/agents/architecture.md` 少寫一個 `supersededBy` 的例外，兩個條件目前行為正確但沒有測試（TBD-7），下次修改時一併處理；GitHub #17～#23 的候選規格與 issue-54 的關係待維護者決定（TBD-4）。issue-53 留下的已知限制：helper 一次最多回 100 個索引名稱，被取代的記憶佔滿時只靠語意找得到的記憶仍可能少給（`top_k` 約 34 以上沒有餘額）；tree 模式少給主要來自多個節點指向同一則記憶，不在範圍內；review-5fde240 的兩項 NICE TO HAVE 未改。TypeScript 7 需要另外安排遷移，Dependabot 已設定略過它與 `@types/node` 的主版本。累積 `stats --effectiveness` 的資料後，再決定語意召回預設與 git 摘要促升規則（issue-52 TBD-3，屆時另開 issue）；通知 `downstream-http-sidecar` 升級前先加 `MEMORIA_HOST=0.0.0.0`；確認 `downstream-cli-container` 的情況。issue-50、issue-51 留下的已知限制：綁在非 loopback 位址時不防 DNS rebinding 讀取（寫入仍因帶 `Origin` 被擋）；仍沒有認證，本機任何非瀏覽器程式都能讀寫；瀏覽器行為只實測 Chrome 159；長度為 0 的 chunked `POST` 不帶 `Content-Type` 會回 415（issue-51 TBD-13，不修）；`setup --serve` 遇到不合法的 `MEMORIA_HOST` 要等前面步驟跑完才失敗（issue-50 TBD-13）；帶 zone id 的 IPv6 位址在啟動訊息裡沒有跳脫 `%`（issue-50 TBD-14）。先前版本留下的：issue-42 留下的已知限制：拿掉 tree index 節點與重建是兩個交易，重建失敗時 session 會留在索引缺口（`stats` 與 doctor 會顯示，`memoria index build` 可補回）；`summary.range` 為 null 或 session 被手動刪除時，重送的結果說法不精確（TBD-6）；拿掉第一個 decision 後，若舊 topic 與其他 session 共用，它的 summary 仍是舊文字（TBD-7）。更新失敗只能靠重送重試，sync 不會重試已促升摘要的更新。CI 的 issue-33「16 個 remember 同時寫入」測試在 2026-11-27 首次偶發 `database is locked`，重跑即過。issue-40 留下的已知限制：stale prune 查效用時每則筆記多帶另一半的 id，約 16k 則過期筆記候選會碰到 SQLite 參數上限（TBD-5）。issue-38 留下的已知限制：用 `git tag -f` 移動的既有 tag 不會被點名（TBD-3）；doctor 的 repo scan 只看提交數。issue-37 留下：向量庫被其他程式獨占鎖住時，remember 的覆蓋率檢查會多等約 5 秒（TBD-1）。CI 的「大量 ingest 期間 recall 持續回應」測試偶有 1/170 左右的失敗，重跑即過，維護者決定不處理。issue-33 留下兩個不阻擋的測試項目（review-d34b352）：超大 TTL 測試沒有斷言 sync 成功，且在 `NODE_NO_WARNINGS=1` 下會假綠（R3-a）；等不到租約時沒有先收掉背景 sync，最壞 20～30 秒才判定失敗（R3-b）。沒有 hard link 的檔案系統退回 `wx` 建 Daily，仍有較窄的時間窗。issue-32 留下的已知限制：`--verify` 接受前後換行 trim 後的值（TBD-9）；前一版 runtime 不擋 `--verify` 與 `--durable` 互斥。issue-31 審查留下兩個不阻擋的項目：部署版 skill 收尾段沒有提到 `tree index`（N-3）；以 root 執行時 SCN-002／003 只印略過（N-5）。`--server`（issue-13 第二階段）維護者已明確延後。已知未修：查詢文字沒有清除指令；規劃器依 committer time 排序，同秒或 rebase 後的提交會讓 range 的 `base..head` 為空或過大；`queryRecallFts` 以 0.001 容差排序，同分結果的順序在不同次執行間可能互換。韓文語尾（如 `습니다`）沒有平假名那樣的分隔方式，仍可能干擾排序，真實語料尚未驗證。

### 歷史摘要（2026-08-14；保留原日期與當時狀態）

- **版本**:`v1.26.0` 已發(2026-08-13,GitHub Release + npm;同日先發 v1.25.1。先前 2026-08-10 同日連發 v1.24.0 → v1.25.0,再前一日連發 v1.22.0 → v1.22.1 → v1.23.0 → v1.23.1)。
- **v1.21.0 = issue-2 Git-Aware v1.1 可用性改進**(`docs/issues/issue-2/`,實測驅動):(a) `repo summarize --pending` 預設不含 diff(104KB → 2.4KB,`--with-diff`/`--limit` opt-in);(b) **pending 骨架一律不自動 promote**(Phase 2 + R1,不分型別與 importance;`--promote` 仍為明示逃生口);(c) 多 repo 情境 recall 務必帶 `project`(文件化,adapter 本已帶)。
- **v1.21.1 = issue-3 修 bug**(`docs/issues/issue-3/`):(a) 非 semver tag 的 `--tag` release 邊界不再退化成全 repo range——semver 比較優先,否則 creatordate fallback(`for-each-ref`,白名單內);(b) context 上限 `maxContextCommits`(200)/`maxContextFiles`(500),截斷永不靜默,`diffstat` 維持全範圍。實測同一 tag:context 157KB → 7.4KB。
- **真實試用已完成**(2026-07-28):對 Memoria 自身 + 一個外部私有 repo(代稱 external-repo,**細節不入版控文件**)跑通 add → sync → `--pending` → agent 回寫 → promote → recall(hit 附 SHA 溯源)→ UFL explicit outcome 全閉環;髒工作區上受控比對 git 狀態 byte-identical。issue-2/issue-3 全部源自這次試用。
- **既有基礎**:Git-Aware Memory v1(v1.19.0)、四平台發佈 + service(v1.20.0)、UFL Phase 0–3 + 語意召回 MVP(v1.18.0),全部 `done`。
- **v1.22.0 = issue-4 + issue-5**(2026-08-09,兩批一起發):(a) **issue-4 Agent-Native 記憶介面**——新增 `recall` / `remember` / `feedback` / `brief` 四個 CLI 命令,補上 skill 型部署下唯一的記憶讀寫與 UFL 回報入口,`brief` 產 `<knowledge>/BRIEF.md` 供 `CLAUDE.md` 以 `@` 引入(不接 hooks 也能開場注入),`recall()` 邏輯零變更;(b) **issue-5 長期記憶語意**——migration 14 側表 `memory_attributes` 承載 durable(豁免衰減與 stale 裁剪)/ supersedes(預設退出召回,資料不刪)/ sensitivity(`export --redact` 代稱化),未標記的資料庫行為不變(已用舊版 build 對照驗證),**assessment 缺點 4／5 至此收斂**。
- **⚠ 發版過程順手修掉一個會踩到真實資料的測試缺陷**:`test-no-clone-install.sh` 未清除繼承的 `MEMORIA_HOME`,在有設該變數的開發機上(本機 `~/.bashrc` 就有設)會**對真實 `~/.memoria` 執行 init、部署 skill、起 server**,同時讓「分離資料根目錄」的斷言失效。已加 `unset MEMORIA_HOME`;另 30 支測試腳本逐一稽核過,全部已把 `MEMORIA_HOME` 侷限在暫存目錄。
- **v1.22.1 = issue-6 修 bug**(`docs/issues/issue-6/`):`recall_fts` 重複列——`importSession` 的兩個語句改用 `ON CONFLICT(id) DO UPDATE`(走 UPDATE trigger,正確汰換索引列)+ migration 15 重建既有索引。影響面經查證只有 `sessions`/`events` 兩張表(其餘 8 處 `INSERT OR REPLACE` 的表沒有 trigger);本機資料庫當時未受污染。**未採用 `PRAGMA recursive_triggers`**——那是連線層的全域行為變更,且只在透過本專案連線時生效。
- **v1.23.0 = 評測讀數 + 直測 + brief 修正**:(a) `stats` / telemetry 新增 `recallRouting.routeUtility`——依 route 分組的已觀測 utility + 冠亞軍 uplift,**這是回答「語意召回是否勝過字面」的讀數**(先前只有 route 次數與 confidence 校準,沒有「哪個 route 比較有用」);(b) `scripts/test-pure-functions.sh` 純函式直測(43 斷言,tsx driver,進 CI);(c) 修 `brief` 把同一則 CLI 筆記列兩次(一則筆記占 session + event 兩個 ref,outcome 兩個都歸因)。
- **⚠ Memoria 已實際接上本機使用**(2026-08-09):全域升級至 v1.23.0;`~/.memoria/knowledge/BRIEF.md` 由 `memoria brief` 產生,並在 `~/.claude/CLAUDE.md` 以 `@` 絕對路徑引入(不放專案 CLAUDE.md——那是版控檔且路徑為絕對);寫入三則 `--durable` 記憶(skill 型整合拍板、停 server 用 PID、另一個容器化部署的 Memoria 為獨立資料),皆屬 **git 抓不到的環境事實**。工程決策不手寫,由 `repo sync` 促升。**(c) 這個 bug 正是實際使用十分鐘後才浮現的——fixture 測不出來,因為它沒有「一則筆記 + 對它回報過 outcome」的組合。**
- **語意召回也已實際接上**(2026-08-09):`skills/memoria-vector` 裝了 devDeps(723MB)、真模型 e2e(`MEMORIA_VECTOR_E2E_REAL=1`)通過、67 個實體 ingest 進 `~/.memoria/.memory/vectors.db`、`~/.bashrc` 設好四個變數。**實測語意勝過字面的案例**:查「停止伺服器行程要注意什麼」對記憶「停 Memoria server 一律用 PID 精準停」——keyword 0 hits、vector 命中且排前二。另**確認 libSQL 原生向量是真的在運作**(獨立探針:`vector_distance_cos` 與手算餘弦一致、`vector_top_k` 走 ANN 索引排序正確)——當初 §13.2 證偽的是 `mcp-memory-libsql` 那個 MCP server,不是 libSQL 本身。
- **v1.24.0 = issue-7 修 bug + 覆蓋率讀數**(2026-08-10):促升後自動建 tree 索引,`tree` 模式終於看得到 git 記憶,bridge payload 也不再靜默縮水;`stats` 新增 `memoryIndex` 覆蓋率(缺口才出聲)。**既有資料庫仍需跑一次 `memoria index build` 回填**——`stats` 會提醒。修法的真正價值是**消除一個會復發的手動步驟**:每次 `repo summarize --submit` 促升都會製造新缺口,先前得靠人記得補索引。
- **issue-7 先於 issue-8 發版的理由**(2026-08-10 優先序評估):兩者不對稱——issue-7 是**已寫完待發版的正確性修復**,issue-8 是**待決策未實作的資源上限**。issue-8 的觸發條件(並行 vector 召回)在 skill 型單人使用下不成立,本機 12 核/31GB 吃得下 4 個並行(~2.4GB / 7.2 核);它真正會痛的是多客戶端 HTTP server 部署。在 4 項待確認拍板前動工,寫的程式很可能要重寫。
- **⚠ 那台「被拖垮」的主機已定案,與 Memoria 無關**(2026-08-10,取得 `freeze-monitor` 原始資料 + `journalctl --list-boots` 後查明):是**兩件互不相干的事**——(a) 8/09 兩次瞬間重開是 **CPU 過熱觸發硬體 thermal shutdown**(boot id 三度更迭、間隔 84s/64s 冷開機、四個 boot 的 `-p err` 全空而 journald 早已持久化=錯誤沒機會落盤、斷電前溫度 10 秒跳 21.4°C 且 `cargo test` 吃 427% CPU、歷史高點 103.1°C);(b) 8/10 那 16 分鐘全機卡頓是 **`fstrim`**(週一 timer,`disk_busy_ms` 打滿 10000ms/取樣,而 `memory_psi_full` 全程 0.00)。Memoria 從未進 `top_processes`/`top_memory_processes`(0 次命中)、容器零 OOM。**同時修正了 issue-8 的規格前提**:該主機實測 `mem_available` 17.9–28.3GB(實體至少 32GB),不是先前臆測的 8GB/4 核——issue-8 因此從「迫在眉睫」降級為**理論缺口**。
- **v1.25.0 = issue-9 語意信心語意化**(2026-08-10):語意路徑不再填字面 `relevance`,`confidence` 回 `null`(「無法評估」)而非 0(「評估過,很差」),並新增 `meta.confidence_basis` 說明數字的來源(`lexical_coverage` / `unavailable` / `no_hits`)。**envelope 契約變更**——`confidence: number` → `number | null`。**發 minor 而非 major 是刻意的**:契約字面上是 breaking,但實際影響面只有 opt-in 的 vector route,未設 `LIBSQL_URL` 者輸出一字不變;CHANGELOG 以 ⚠ 標明。`VectorRow.relevance` 型別設為 `never`,讓編譯器擋住日後有人再把字面分數填回這條路徑——不變式由型別保證而非註解。順手修掉 `test-vector-recall.sh` 繼承開發機 vector 環境變數的缺陷(與 v1.22.0 的 `MEMORIA_HOME` 同類:它斷言降級矩陣,卻讓「`LIBSQL_URL` unset」的案例連上開發者的真實向量庫)。原始問題描述如下:
- **issue-9 的原始現象**:**語意召回成功時 `confidence` 反而回報 0**——vector 路徑的 `relevance` 用 `tokenCoverage()`(字面覆蓋率)填值,於是「查詢與記憶字面重疊越少 → 信心值越接近 0」,而字面不重疊正是語意召回存在的理由。helper 算了 cosine distance 但在 `recallVector` 被丟棄;`hits[0].relevance ?? hits[0].score` 的 `??` 也不會 fallback(0 是有效值)。**與 RFC §5b 明文相違**(該處寫 confidence 應為 fused score)。連鎖影響:UFL confidence×utility 校準對 vector 路徑失真——**v1.23.0 加 `routeUtility` 就是為了回答「語意是否勝過字面」,而校準那半邊目前對 vector 沒有意義**。召回本身完全正確,壞的只有元資料,所以 e2e 測不出來。
- **v1.25.1 = `brief` 漏過濾 supersede**(2026-08-13,由另一 session 交接、本 session 查證後發版):`recall` 自 issue-5 起就會過濾 `superseded_by`,但 `queryBrief` 從未查過 `memory_attributes`——決策查詢與 UFL 區塊都沒有。結果是用 `--supersedes` 寫的更正,會與被它取代的舊說法一起出現在 `BRIEF.md`,相隔兩行且無任何標記說明何者為現行。**這在 brief 比在其他輸出面嚴重**:`BRIEF.md` 是唯一經 `@knowledge/BRIEF.md` 自動載入每個 session 的檔案,而目前沒有刪除單筆記憶的指令,所以在這裡過濾是唯一解法。決策查詢在 SQL 層過濾、UFL 在 `.slice(0, topK)` 之前過濾——**兩處都不能撈完再濾**,否則 `LIMIT topK` 會產出「topK 減去被取代數」筆。已對修正前的 build 驗證新斷言會紅。
- **⚠ 同批交接了四個未處理的上游問題**(2026-08-13,已各自展開為 issue 文件,全部查證過):[issue-10](issues/issue-10/README.md) release tarball 不含 `skills/memoria-vector`(**npm 路徑正常、tarball 路徑壞掉**,v1.23.1 只修了前者);[issue-11](issues/issue-11/README.md) `@huggingface/transformers` 在 helper 的 devDependencies 但 local provider 執行期必需;[issue-12](issues/issue-12/README.md) `doctor` 不檢查向量層——前兩者的失效目前沒有任何指令會說出來;[issue-13](issues/issue-13/README.md) HTTP 缺 `/v1/brief` 且主命令無法改走 server,sidecar 部署不成立。**交接原文說「HTTP 缺 `/v1/brief` 與 `/v1/feedback`」,查證後 feedback 是有的**(`server.ts:343` 的 `POST /v1/recall/:id/outcome`),缺的只有 brief——是 CLI 與 HTTP 命名不一致造成的誤判。
- **v1.26.0 = 語意召回交付鏈補完(issue-10 + issue-12)**(2026-08-13):(a) **release tarball 終於帶上 `skills/memoria-vector`**——`install.sh` 裝出來的 Memoria 先前**不可能**跑語意召回,而且是靜默的(helper 找不到 → `unavailable` → fail-open 退回字面召回,無錯誤無警告)。v1.23.1 用 `files` 修好了 npm 那半邊,這半邊被留下,同一個症狀換一個成因活了下來。逐檔複製而非 `cp -R`(helper 的 `node_modules` 是 ~850MB devDeps,必須維持 opt-in),打包腳本**雙向斷言**:該有的三個檔要在、`node_modules` 不准在。(b) **`doctor` 開始報向量層**——`inspectVectorLayer()` 放在 `core/recall-vector.ts`(純加法)而非 doctor 命令裡,因為重寫一份解析順序會漂移,然後自信地診斷一個 recall 從不載入的 helper。**未設 `LIBSQL_URL` 算通過**(opt-in 沒開 ≠ 不健康),`DoctorCheck` 型別與 `--json` 契約都沒動。實作中補掉一個規格漏寫的坑:`resolveHelperScript()` 對 override 原樣回傳不驗存在性,照抄會把打錯字的 override 報成健康。
- **⚠ 2026-08-13 由下游回報開出兩個新 issue,其中一個影響本機日常使用**:[issue-15](issues/issue-15/README.md) 自然語言中文查詢召不回(整句成單一 token,要求逐字出現;實測使用者真實 `~/.memoria` 確認)、[issue-14](issues/issue-14/README.md) `db_integrity` 誤報且訊息不帶證據(根因未定位,本 issue 只修可診斷性)。**issue-15 優先於 issue-14**:前者影響使用者本人每天的召回品質,後者只影響一個下游的健康訊號可讀性。
- **下一步**:(a) **讓真實 recall/outcome 資料累積**——四種 route 都可用了,現在純粹缺使用量,且 issue-9 修好後 calibration 讀數才有意義;(b) **語意召回交付鏈已補完**——issue-10/12 於 v1.26.0、issue-11 於 v1.26.1 交付,三段(沒交付 / 交付了跑不動 / 壞了沒人說)全數收斂;剩下的 [issue-13](issues/issue-13/README.md) 是能力缺口而非交付缺口,且有下游在等第一階段;(c) **[issue-8](issues/issue-8/README.md) 待評估**:vector helper 每次 spawn 吃 624MB 且無並行上限(潛在風險,非已發生事故;優先序理由見上);(d) 工程債:`repo-facade` 抽取(等下次動 repo 邏輯)。
- **Antigravity 契約已於 2026-11-02 用真實 `agy` 1.4.4 校準**(見 §6)。

---

## 1. 專案座標

- 位置:`github.com/raybird/Memoria`,分支 `main`,npm 套件 `@raybird.chen/memoria`。
- 技術:TypeScript CLI + HTTP(`node:http`)+ Node SDK,共用 `src/core/`。`better-sqlite3` / `commander` / `zod`。pnpm、ESM-only、TS strict。
- 權威指令來源:`package.json` scripts 與 `.github/workflows/ci.yml`。本機測試順序照 CI。
- 讀這幾份就懂全貌:`CLAUDE.md`(規則)、`AGENTS.md`(長文指南)、`RFC.md`(roadmap 索引)、`docs/RFC-*.md`(設計)。

### ⚠️ 兩條鐵律(每次都要守)

1. **commit 訊息絕不含 `Co-Authored-By` 或任何 AI 署名**,只寫功能描述,不加尾行。
2. **回應一律繁體中文(台灣用語)**;文件內若需日期,用具體系統日期。

---

## 2. 出貨紀錄（v1.13.0 → v3.2.0）

| 版本 | 主題 | 一句話 |
|------|------|--------|
| v1.14.0 | FTS5/BM25 | keyword 召回改 FTS5 `MATCH` + `bm25()`,短詞/CJK 回退 LIKE(嚴格超集,無退化) |
| v1.15.0 | confidence 解耦 | `confidence` 改用 decay-free relevance;recall telemetry 加 `query_hash`/`token_count`/`top_confidence` |
| v1.15.1 | adapter 去重 | `shouldWrite` 改 content-aware,`dedupeWindowSec` 接上(原本是死參數) |
| v1.16.0 | 重構 + 測試網 | 抽出 `StdinHookAdapter` 消三份重複;新增 `test-migrations.sh` + `test-http-api.sh` 並進 CI |
| v1.16.1 | CJK gate | adaptive gate 改 CJK 加權長度,短中文查詢不再被誤略過 |
| v1.16.2 | Zod 邊界 | 5 個 POST handler 改 `readValidatedBody` + Zod(`.passthrough`),畸形 body 回 400 |
| v1.16.3 | 抽取去重 | `parseDecisionEvent`/`parseSkillEvent` 統一到 `src/core/extract.ts`(sync/recall/telemetry 三處共用) |
| v1.17.0 | adapter 契約 | Codex 驗證正確(僅改註解);Antigravity 修好(改 transcript-based + 扁平輸出);加 `MEMORIA_ADAPTER_DEBUG` |
| v1.18.0 | UFL + 語意召回 | UFL Phase 0–3 全數 ship;`mode:'vector'`(本地 e5 + libSQL 原生向量 + RRF,選用 fail-open);HTTP body 上限 + install.sh SHA256 驗證;CI 拆平行 job |
| v1.19.0 | Git-Aware Memory v1 | issue-1 Phase 0–6:唯讀觀察 → 增量掃描(migrations 9–13)→ 事件推斷(含 history rewrite)→ deterministic 摘要 + agent 回寫 → promotion 進 recall 語料(hit 附 `source` SHA 溯源);`repo` 七個子命令 + `/v1/repos/*` + 8 支 e2e;非侵入性總驗收 byte-identical |
| v1.20.0 | 發佈與服務化 | Linux/macOS × x64/arm64 四平台 no-clone 產物(對應 runner 實測後才發);`memoria service` 免 sudo 管理 LaunchAgent / `systemd --user`;修好 npm/npx 模式的 skill wrapper 部署;新增 npm 打包 E2E 與 Ubuntu/macOS CI 矩陣 |
| v1.21.0 | Git-Aware 可用性(issue-2) | `--pending` diff 改 opt-in + `--limit`(payload -97.7%);pending 骨架一律不自動 promote(含 R1 收緊,`--promote` 為逃生口);多 repo recall 帶 `project` 文件化 |
| v1.21.1 | Git-Aware 修 bug(issue-3) | 非 semver tag 的 release 邊界 creatordate fallback(不再退化成全 repo range);context 上限 `maxContextCommits`/`maxContextFiles`(截斷不靜默,diffstat 全範圍) |
| v1.22.0 | Agent-Native 介面 + 長期記憶語意(issue-4/5) | CLI 補 `recall`/`remember`/`feedback`/`brief`(skill 型部署下唯一的讀寫與 UFL 入口);migration 14 `memory_attributes` = durable 衰減/裁剪豁免 + 明示 supersedes(**召回預設變更**,零標記時 no-op)+ `export --redact`;修掉 `test-no-clone-install.sh` 會踩真實 `~/.memoria` 的缺陷 |
| v1.22.1 | `recall_fts` 重複列(issue-6) | `importSession` 改真正的 upsert(`ON CONFLICT DO UPDATE`,走 UPDATE trigger)——REPLACE 的隱式 DELETE 不觸發 FTS delete trigger,重複 `sync` 同一 id 會讓召回命中翻倍;migration 15 重建既有索引 |
| v1.23.0 | 評測讀數 + 直測 + brief 修正 | `recallRouting.routeUtility`(依 route 分組的已觀測 utility + uplift,兩種 route 都有 outcome 才給 `best`);`test-pure-functions.sh` 純函式直測 43 斷言(tsx driver);修 `brief` 把同一則 CLI 筆記列兩次 |
| v1.23.1 | vector helper 入包 | helper 的 `.mjs` + package.json 納入 npm `files`(node_modules 不入,包 1.20→1.22MB)——先前 `resolveHelperScript()` 在 npm 安裝下**永遠**解析不到 helper,`mode:'vector'` 靜默退回 `vector_unavailable`。helper 依賴仍為明示 opt-in;`test-npm-install.sh` 釘住解析路徑與「不含 node_modules」 |
| v1.24.0 | promotion 建索引(issue-6→7 系列的最後一項) | 促升的兩個呼叫點各補一次 `buildMemoryIndex`(**刻意在 `promoteSummary` 的 transaction 之外**,best-effort——促升不因索引失敗而回滾);`stats.memoryIndex { sessions, indexed, missing }` 讓缺口可見(**不放 `verify`**:`VerifyStatus` 無 `warn` 且 `health()` 也呼叫它)。實測 ~3ms/session,不隨語料成長 |
| v1.25.0 | 語意信心語意化(issue-9) | `confidence: number \| null` + `meta.confidence_basis`——語意命中不再套字面覆蓋率,回 `null`(無法評估)而非 0(評估過且很差);連帶讓這類召回退出 calibration 分桶,不再偽造「低信心高效用」。`VectorRow.relevance` 型別設為 `never`(不變式由編譯器保證);CLI 顯示 `n/a` 而非退回 RRF score(那是 ~0.016 的另一個尺度)。⚠ 契約變更但只影響 opt-in 的 vector route |
| v1.25.1 | `brief` 漏過濾 supersede | `queryBrief` 從未查 `memory_attributes`,被取代的舊說法與它自己的更正並列在**唯一會自動載入每個 session** 的 `BRIEF.md` 裡,無標記可辨。決策查詢改在 SQL 層 `LEFT JOIN` + `superseded_by IS NULL`,UFL 區塊在 `.slice(0, topK)` **之前**過濾——撈完再濾會讓 `LIMIT topK` 少給筆數。不提供 brief 版的 `--include-superseded`(自動載入的衍生檢視必須只呈現一個版本);零標記與舊 DB 行為不變 |
| v1.26.0 | 語意召回交付鏈(issue-10 + 12) | tarball 補上 `skills/memoria-vector`(逐檔複製,`node_modules` 維持 opt-in;打包腳本雙向斷言「該有的要在、不該有的不准在」)——先前 `install.sh` 路徑**不可能**跑語意召回且完全靜默;`doctor` 新增向量層檢查(`inspectVectorLayer()` 與解析邏輯同檔,未啟用算通過,`--json` 契約不變) |
| v1.27.0 | HTTP 取得 brief(issue-13 第一階段) | `GET /v1/brief?project=&days=&top_k=`,回傳 `BriefData` **與**渲染好的 `markdown`(只回 JSON 會逼每個呼叫端自己重寫一份 `renderBrief`——repo 外的第二個渲染器);刻意**不寫** `<knowledge>/BRIEF.md`(sidecar 情境下那是 server 容器的檔案系統);非法 `days`/`top_k` 回 400 而非靜默退回預設。順手拿掉 `server.ts` 檔頭「Routes (12 endpoints)」那個漂移到 19 條的手動計數 |
| v1.27.1 | 健康檢查誤報 + 三項相鄰修正(issue-14) | `db_integrity` 在**任何其他行程**寫過同一檔案後謊報 FTS5 索引損壞且不重啟不恢復(根因在 better-sqlite3 的連線層快取,經 Rust sqlx 對照收斂到讀取端 binding);完整性檢查改用**每次重開、用完關閉**的專屬連線,**絕不可 pool**(重新 prepare 清不掉,只有重開有效),`test-http-api.sh` 會為此紅燈。失敗訊息改為帶出實際值(三態:no rows / N row(s) / threw)。另修:`verify` 面對真損壞會在 `initDatabase` 整個拋出而列舉不出檢查;`db_connect` 重複回報導致 `health()` 用 `.find()` 對讀不動的 DB 回報 `db: 'ok'` |
| v1.28.0 | 中文查詢召不回(issue-15) | CJK 連續段切成重疊 n-gram,**n 由呼叫端的 `minLength` 決定**(FTS 要 3、正好對上 trigram 索引;覆蓋率/tree 要 2)。**固定 2-gram 會讓 `keyword` 路徑比不改更糟**——低於 FTS 長度門檻被濾光、MATCH 變空、退回逐字 LIKE。實測真實語料期望答案命中 5/12 → 7/12,總回傳僅 21 → 24。`confidence` 跟著新切分走(拍板;不跟著走會讓正確命中回報 0,即 issue-9 修掉的形態),代價是中文分數被無法命中的窗格稀釋、跨語言不可比 |
| v1.28.1 | 中文片語 vs 英文同構查詢(issue-16) | v1.28.0 之後中文**單詞**召得回、中文**片語**兩半都在語料裡仍回 0,而 `memory recall` 可以——英文拿 OR 語意、中文拿「整串連續」語意。兩機制疊加:4 字查詢只產出跨詞邊界的 3-gram(語料中永不存在),而承載語意的 2 字詞在 trigram 索引上結構性不可達;且 `queryRecallLike` 比對 `%整個原始查詢%` 所以救援網也接不住。修法:LIKE fallback 對 token 做 OR(整句保留為其中一項),候選 **over-fetch ×4** 才評分——不放寬取回量的話放寬 WHERE 是自我抵銷的。實測期望答案 5/12 → 10/12。⚠ **精確度代價刻意接受**:總回傳 11 → 38,集中在常見詞組成的短中文查詢(`發版流程` 0 → 5 筆而僅 1 筆相關);沒有便宜的分離法(雜訊 relevance 0.33,但正確命中最低到 0.18),需詞頻加權才治得了 |
| v1.29.0 | 記憶的嚴重度與範圍 | `brief` 新增 pinned 區（`retention='durable'` 免輪替）、依 cwd 產出 per-project BRIEF（`--global` 可還原）；新增 `mark` 讓既有記憶（含 git 促升的決策）可被標記；`doctor` 報向量索引覆蓋率 |
| v1.29.1 | 發布路徑改走 OIDC | npm publish 改用 trusted publishing（OIDC），移除 `NODE_AUTH_TOKEN`——**移除是修復的一部分，不是事後整理**：secret 一旦刪掉，`${{ secrets.NPM_TOKEN }}` 會展開成**空字串**，npm 拿那個空 token 去認證而不是退回 OIDC，半套遷移的失敗長得跟 trusted publisher 設錯一模一樣，會把下一個人送去 debug 錯的那一邊。npm 在 publish 前一步升到 12（Node 22 內建 10.9.x，OIDC 需 >= 11.5.1），不在 job 開頭升是為了讓上面所有步驟維持在受測過的工具鏈上。另修：`gh release create` 在 release 已存在時失敗，使其後步驟全部不可重跑（v1.29.0 實際踩到，只剩「刪掉已發布的 release」或「燒掉一個版號」兩條路），改為冪等的 create ／ `upload --clobber` + `edit`。⚠ **套件內容與 v1.29.0 完全相同**，此版存在只是因為發布路徑不發一次就驗不了。另修**兩支安裝 gate 測試**（`test-npm-install.sh`、`test-no-clone-install.sh`，全 repo 只有這兩支做 `checks.every(ok)`）繼承開發者的向量環境變數：`MEMORIA_EMBED_PROVIDER=local` 讓收尾的 `doctor --json` 對「刻意不帶 embedding runtime」的打包產物報缺套件，`checks.every(ok)` 就把**正確的診斷**變成紅燈；`LIBSQL_URL` 同樣外洩，一直拿維護者的真實向量庫去量測試的暫存 DB（embedded=92 expected=0），只因分母碰巧是 0 才沒爆。no-clone 那支更諷刺——該斷言正是為了釘住 issue-12 的邊界「向量層關閉時 `every(ok)` 仍須成立」，而繼承來的變數把它要觀察的『關閉』給打開了。CI 兩個都沒設所以看不到，是連續卡住兩次發布才浮現；補上 `test-vector-recall.sh` 自 v1.22.0 起就有的同組 unset |
| v1.30.0 | dismissed 摘要、setup --agent、embed 分批、--merge 去重 | **issue-21** 摘要新增 `dismissed` 狀態與 `repo summarize --dismiss`／`--dismiss-pending --type`（HTTP 兩個端點）：團隊 repo 的他人 merge／release 骨架原本只能補成 enriched 才能清掉，而那必然促升；`isPromotable` 改為只放行 enriched，已在 recall 的摘要拒絕 dismiss（409）。**issue-22** `setup --agent claude-code` 另部署到 `~/.claude/skills/memoria`（Claude Code 只掃這裡），以 `DATA_ROOT` 檔綁定 data root；只覆蓋 frontmatter 同時帶兩個部署標記的副本，且先備份到 `<memoria-home>/.agents/skill-backups/`——標記存在每份模板裡，手動複製再改過的副本也帶；手寫 skill 在任何寫入前拒絕。部署模板改寫為觸發時機導向。**issue-20** `repo summarize --merge` 與 sync 共用 `parseMergeSourceRef`，不再對同一 merge 建兩筆摘要（地雷 M-2）。**issue-19** `embedLocal` 依 `MEMORIA_EMBED_BATCH`（預設 32）分批，771 筆 21.9GB OOM → 約 2.5GB 持平（地雷 M-1）；單筆查詢不讀此變數。⚠ 疊合 rebase 時 `test-repo-summary.sh` 文字合併乾淨卻語意衝突（fixture 累積狀態），每個 tip 都需完整 CI |
| v1.30.1 | 升級後的語意召回提示、release 驗證等 npm | **issue-23** 全域 `npm i -g` 升級會換掉整個套件目錄，連同 `skills/memoria-vector/node_modules` 裡的 helper 依賴與 e5 模型快取（模型在 transformers.js 自己的套件目錄 `.cache/`，**不在** `~/.cache/huggingface`）；recall 照設計 fail-open，只剩字面命中且不報錯。`doctor` 的 embedder fix 補上升級成因、每次升級後重裝、暖機命令（空 stdin 不會載入模型，所以命令必須帶查詢）；INSTALL／OPERATIONS 加升級步驟。依賴搬出套件目錄的根治另開 issue；⚠ 已知下游把 helper 腳本的完整路徑寫死，搬遷時 helper 本身不可移位。**issue-24** `release.sh publish` 驗證改為先查 GitHub Release 與 parity，最後以 `@<版本>` 輪詢 npm 至多 5 分鐘：`latest` 在 publish 後幾分鐘內仍指向上一版，v1.30.0 因此在發版成功後誤報失敗。 |
| v1.31.0 | 語意召回依賴搬出套件目錄、setup --vector | **issue-25** helper 依賴與模型改放 `${XDG_CACHE_HOME:-~/.cache}/memoria/vector/`。依賴目錄以 helper `package-lock.json` 的雜湊命名，只認帶 `.complete` 的目錄，模型放 `models/`；全域升級不再清空，只有依賴清單改變時才需重跑。`memoria setup --vector` 依 provider 安裝並暖機，npm 與暖機都在暫存目錄完成後才標記並改名，中斷不留下假的已安裝。⚠ **helper 依賴載入順序變更**（§8 下游契約）：旁邊有 `node_modules` 時照舊，含模型快取位置；helper 腳本位置與 stdin/stdout 不變。doctor 經 `node deps.mjs` 判定，雜湊規則只有一份。四輪獨立審查（1ffc3a2 RETURN → 113c6de／b525453／82214e3 PASS）。另查明本機 `/tmp` 是有使用者配額的 tmpfs，大型安裝會以 errno -122 失敗 |
| v1.31.1 | doctor 覆蓋率修法可執行、bootstrap 失敗訊息 | **issue-27** `vector coverage` 的 fix 原本是帶相對路徑與佔位符的兩行說明，部署版 skill 的收尾卻要 agent 照它做；現在以 `Run: (…)` 結尾，是一行可原樣執行的命令：絕對路徑取自 recall 實際解析到的 helper，payload 寫進暫存目錄，結束碼沿用 ingest。產生器帶專用的 `--sync-target memoria-doctor-repair`，因為 `run-sync-with-enhancement.sh` 會推進預設 target 的游標，沿用預設時修法會 rc=0、embedded=0（審查 d22e5cb S-1）。`MEMORIA_DB_PATH` 指向別處時不印命令（S-2）。**issue-26** `test-bootstrap.sh` 的 `setup --vector` 呼叫失敗時印出是哪一步與命令輸出，不再被 `set -e` 靜默結束 |
| v1.31.2 | AGENTS 共用入口、brief 接線與雙語指南 | `brief` 印出共用 `AGENTS.md` 讀取指令與 Claude 的 `@AGENTS.md`／brief imports，依專案使用絕對路徑，並跳脫 import 路徑空白；輸出 markdown、JSON、recall 與 schema 不變。中英文 README 精簡，CLI／API／SDK 與 Agent 整合另立雙語指南；架構契約移至 `docs/agents/architecture.md`。安裝指南與部署 skill／REFERENCE 補上 runtime 升級後對既有 data root 重跑 setup（Claude 副本帶 `--agent claude-code`），再產生 brief 並接線；npm 升級不會自動刷新已部署副本。語意 helper 依賴與模型快取未變。 |

| v1.32.0 | 一次 setup 完成 agent 記憶接線 | **issue-28**：互動與明確非互動 onboarding、使用者 `install.json` 持久預設、per-root 向量設定、Codex／Claude skill 與 AGENTS／CLAUDE 受管理接線、brief、模型暖機／全量 ingest／coverage 與隔離 probe。預檢涵蓋資料根內部目標與完整祖先鏈，拒絕手寫 skill、衝突與未知 symlink；各輪跨根設定與空向量檔問題已修復。[完整交付審查](issues/issue-28/review-8b6c06d.md) PASS，報告提交 `a24653b` 已驗證 artifact 例外並 fast-forward 合併。乾淨 CI 的向量測試依賴準備順序另於 `7211b81` 修正並經[局部獨立審查](issues/issue-28/review-7211b81.md) PASS。舊 `setup --vector` 保留依賴安裝／暖機語意；完整升級用 `setup --scope global --memoria-home <existing-data-root> --agent both --vector --yes`，依需要選 host／基本模式。schema、recall 預設、helper 路徑與 cache 鎖檔不變。 |

| v1.33.0 | 本機唯讀記憶工作台 | **issue-30**：`serve --ui`、分頁與完整理由／來源、精確 project／environment、標記、明確搜尋與 brief、深淺色／鍵盤／手機／網址恢復。獨立 loopback router、同源與 CSP、內嵌離線資產；schema／recall 排名／普通 serve 行為不變。產品／文件獨立 PASS，main 完整 CI 及 Release workflow 全綠；2026-10-26 GitHub Release、四平台 tar／checksum、公開 Linux tar parity／SHA-256、npm@1.33.0 均確認。 |
| v1.34.0 | host skill 改連結到資料根 | **issue-29**：`setup --agent` 讓 `~/.claude/skills/memoria`、`~/.codex/skills/memoria`（或 `$CODEX_HOME`）以 symlink（Windows junction）指向 `<memoria-home>/.agents/skills/memoria`，不帶 `--agent` 的 setup 即同步所有 host。Memoria 連結（目標尾端 `.agents/skills/memoria` 且為帶兩項標記的實體目錄或已不存在）重連不備份，空目錄直接轉連結，舊版實體副本首次升級時整份備份後轉連結；手寫、他處連結、連鎖／祖先 symlink、canonical 本身為 symlink 皆在寫入前拒絕。host 與 canonical 相同或互相包含以 dev+inode 判定並拒絕（預檢與刪除前各一次）。兩輪獨立審查：[e478053](issues/issue-29/review-e478053.md) PASS（S-1 補 dev+inode、S-2 只補文件，皆使用者決策）、[38a3db3](issues/issue-29/review-38a3db3.md) PASS。⚠ 經 host 路徑的修改會被下次 setup 覆蓋且不備份。Windows junction 與真實宿主經連結探索未實機驗證。schema、recall、helper 路徑不變。 |
| v1.35.0 | brief 依專案分配與數字修正 | 近期決策的 `--top-k` 格數依專案輪流分配（固定上限 2、3 實測只露出 4～5 個專案）；`期間決策` 改報窗口內實際筆數；常駐約束上限 180 → 800 字；高效用區塊要 2 次觀察、略過已釘選、合併同一 git 摘要並在 topK 前過濾範圍；`totals.utility_unproven` 為新增欄位。schema、recall 排名與 prune 門檻不變。main 完整 CI 通過後發版。 |
| v1.35.1 | setup 不再誤刪引用標記後的內容 | `upsertManagedBlock` 原以 `indexOf` 找標記，內文引用開始標記時，從該處到真正結束標記之間全被刪除。新增 `findManagedBlock`，只接受獨占一行且不在 code fence 內的標記。不成對時在檔尾新增區塊。schema、recall、brief 不變。main 完整 CI 通過後發版。 |
| v1.36.0 | Antigravity 契約校準與韓文、片假名召回 | 以真實 `agy` 1.4.4 重寫 adapter，舊範本會讓 agy 丟棄整個 `hooks.json`（見 §6）。tokenizer 納入片假名與韓文，平假名維持分隔符。`brief`、`doctor` 顯示掃描落後；merge／release 寫回時自動略過已涵蓋的 commit range 骨架；`stats --zero-utility` 與 opt-in 的 `telemetry.storeQueryText`。migration 16 新增可為空的 `recall_telemetry.query_text`。main 完整 CI 通過後發版。 |
| v1.36.1 | 向量庫遇鎖改為等待 | `@libsql/client` 預設不等鎖，兩個 session 同時 ingest 時第二個立刻 `SQLITE_BUSY`，ingest 期間的語意召回也會靜默退回字面查詢（1600 筆實測 52/134 失敗）。`vector-ingest` 設 300 秒（四個並行時單一語句最久等 53 秒），`vector-recall` 設 1.5 秒（留在 helper 的 4 秒預算內）。不動 helper 的 lockfile，不必重跑 `setup --vector`。main 完整 CI 通過後發版。 |
| v1.37.0 | 收尾補向量只嵌入變更列（issue-31） | 多個 agent 收尾一起卡住：半寫入的長名稱 skill 筆記沒有記憶節點，doctor 修法補不到它而永遠 `missing>0`，每次又全量重 embed（2183 筆 135 秒、2.6GB）。Skills 檔名超過 200 bytes 截斷加雜湊；新筆記寫檔失敗時撤回；`vector-ingest` 只 embed 新增或變更的列並維持逐列提交（單一交易會讓大批 ingest 期間的 recall 超時，審查 M-1），輸出 `embedded` 改為本次寫入數並新增 `unchanged`；doctor 有 tree index 缺口時回報並讓修法先 `index build`。缺 2 筆修法 1.2 秒，4 支並行各 1.8 秒。helper lockfile 不變，不必重跑 `setup --vector`。兩輪獨立審查，第二輪 PASS；main 完整 CI 通過後發版。 |
| v1.38.0 | 狀態類記憶附查證命令（issue-32） | `remember --verify "<命令>"` 把快照類記憶標成狀態類：recall 顯示「截至 <UTC 日期>；據以行動前先跑：<命令>」，brief 的常駐、決策、環境、高效用區都附查證行，有查證行時統計行之後加一行固定說明；Memoria 只存字串、只顯示，任何路徑都不執行（SCN-006 以 `touch` 斷言）。與 `--durable` 互斥（remember、mark 都擋），`--verify` 拒絕空白、換行與控制字元。BRIEF 正文顯示產生時間。migration 17 新增可為空的 `memory_attributes.verify_cmd`，零狀態記憶時輸出只多產生時間；前一版仍可讀寫升級後的資料庫但不擋互斥。skill 指引走 skill 型整合，不接 hooks；Claude Code 與 Codex 實測都先跑查證命令再回答。三輪獨立審查（5657988 PASS、4e78e45 RETURN、95eeb7c PASS）；main 完整 CI 通過後發版。 |
| v1.39.0 | 多程式共用資料根時的並行寫入（issue-33） | 同一 repo 的多個 worktree 各開一個 CLI 同時 `repo sync` 時，每種 git 事件與目前有效的 ref 都會多一份；改由共用資料庫的 `git_sync_leases`（migration 18）跨程式租約序列化：預設 TTL 60 秒、執行中續約、過期可接手，等超過 `MEMORIA_REPO_SYNC_WAIT_MS`（預設 120 秒）回 `repository_sync_busy`（CLI exit 1、HTTP 409）；dry-run 只等待、不取得租約。Daily 筆記改為只附加，新檔以暫存檔加 hard link 出現，16 個程式同時 `remember` 不再掉條目，輸出位元組不變。SQLite 鎖等待明確寫成 5 秒，行為不變。前一版仍可讀寫升級後的資料庫但不理會租約，共用資料根的 runtime 要一起升級。三輪獨立審查（9d76366 RETURN、680ed91 PASS、d34b352 PASS）；main 完整 CI 通過後發版。 |
| v1.40.0 | recall、remember、brief 說清楚自己看不到什麼（issue-34～38） | recall 把一則筆記的 `note-`／`noteev-` 兩筆合成一個名額並補滿 top-k（issue-34）；recall meta 加 `vector_hits` 與 `project_known`，說明語意路線有沒有貢獻、專案有沒有任何記憶（issue-35）；部署的 skill 寫明 `recall --json` 的形狀、`[ n/a ]` 的意思與測試查詢怎麼回報（issue-36）；`remember` 在向量庫有缺口時當下提示，筆數與 doctor 相同（issue-37）；brief 的未掃描 commit 只算登記的預設分支與 tag，並點名沒 sync 過的 tag，`/v1/brief` 多 `unscanned_tags`（issue-38）。沒有 migration，helper 的 lockfile 沒變。每個 issue 都經獨立審查 PASS 後 fast-forward 併入 main。 |
| v1.40.1 | `feedback --used` 標明為不影響寫入（issue-39） | CLI 一定送分數、`used` 只在沒有分數時推算，所以 `--used` 從來不影響寫入；`--help`、CLI 與 API 雙語文件改為照實說明，部署的 skill 不再提 `--used`，改為用在工作上帶 `--hits`、只是測試時不帶 `--hits`（不累積效用），並寫明效用只會把低分記憶往後排。寫入語意、schema、HTTP 與 SDK 都沒變。三輪獨立審查（430907e、03683f0、3d70567 皆 PASS）；筆記兩半效用分開記的問題另開 issue-40。 |
| v1.40.2 | 筆記的效用不論回報哪一半都算數（issue-40） | `feedback --hits` 把效用記在傳入的 id，recall 只留筆記的一半；recall 加權、stale 與 consolidate prune、brief 高效用區塊改為讀取時依指紋加總 `note-`／`noteev-` 兩半，既有資料立即生效，寫入不變 |
| v1.41.0 | 摘要寫回回報促升結果，重送已促升的摘要會更新 recall（issue-41、issue-42） | 寫回結果新增 `promotion`（`promoted`／`updated`／`not_eligible`／`already_promoted`／`failed` 加 `promotion_error`），sync 補做所有漏掉的促升並逐筆處理失敗；已在 recall 的摘要重送時改寫摘要文字，decision 依文字比對沿用、新增或標記已取代，tree index、FTS 與向量跟著更新 |
| v1.41.2 | merge 摘要的 context 只算這次合併帶進的提交（issue-44） | merge 的 `--pending` context（提交、變更檔、diffstat、diff）、新骨架統計與人看的範圍改用 `contextBaseOf`（`<merge>^1..<merge>`），與覆蓋判定共用；存下的 base 仍是 merge-base、`range_fingerprint` 不變；`--range … --type merge` 同樣把 head 當成 merge；已寫入的摘要不自動更正 |
| v1.41.1 | `top_k` 與 `--verify` 的輸入驗證收緊（issue-43） | HTTP（`POST /v1/recall`、`POST /v1/wiki/file-query`、`GET /v1/brief`）與 CLI 三個 `--top-k` 共用 `isValidTopK`，一律要求 1～100 的整數，其他值回 400 或錯誤並指出範圍；`--verify` 拒絕 Unicode 格式字元（類別 Cf，trim 之前檢查），錯誤訊息指出第一個被拒絕字元的 code point 與位置 |
| v2.0.0 | 改用 Node 內建 `node:sqlite`，Node 下限 22.16（issue-45～48） | **破壞性**：`better-sqlite3` 換成 `node:sqlite`，`engines`、preflight、`install.sh` 都要求 Node 22.16 以上，既有資料免 migration（issue-46）；`tests/**/*.test.ts` 單元測試（issue-45）；語意召回在 1 萬列以內精確掃描、helper 輸出多 `search` 欄位，ingest 把本機向量庫切成 WAL（issue-48）；技能 REFERENCE.md 更新（issue-47）。helper 的 stdin 與腳本位置沒變，stdout 只多一個欄位 |
| v3.0.0 | `serve` 預設只聽 `127.0.0.1`，一般模式 HTTP API 擋跨來源與 DNS rebinding（issue-50、issue-51） | **破壞性**：`serve`、`setup --serve` 與 `service install` 的服務預設綁 `127.0.0.1`，新增 `--host` 與 `MEMORIA_HOST`（只收 IP 字面值，非 loopback 時 stderr 警告，`--ui` 固定 `127.0.0.1`）（issue-50）；一般模式在路由前對帶 `Origin` 的請求、loopback 綁定時 `Host` 名稱不是 `localhost`／`127.0.0.1`／`[::1]`／綁定位址的請求回 403，對 `Content-Type` 缺少或不是 `application/json` 的 `POST` body 回 415（issue-51）；zod 升到 4.6.7 修補 GHSA-mrhx-c7xc-m3w5；新增 Dependabot（不含 `skills/memoria-vector`）；`release.sh` 等 npm 的上限 15 分鐘（issue-49）。經容器網路連入的部署要設 `MEMORIA_HOST=0.0.0.0`；沒有 migration，helper 的 lockfile 沒變 |
| v3.1.0 | 召回記錄命中組成，`stats --effectiveness` 報告各來源記憶的有用率（issue-52） | 召回寫 `recall_telemetry.hit_refs`（命中 id 與是否只靠語意找到），`feedback --hits` 寫 `outcome_hits`；`memoria stats --effectiveness` 依來源（CLI 筆記、git merge／release／commit_range／branch、其他）報告回傳與有用率、語意召回的貢獻、零分召回的來源與歷來覆蓋率，分母為 0 時印「資料不足」。migration 19 加兩個可為空的欄位，舊版 runtime 仍可使用；召回結果、排序與 HTTP API 不變，helper 的 lockfile 沒變 |
| v3.1.1 | 被取代的記憶不再佔召回名額（issue-53），語意 helper 與 tsx 依賴的漏洞修補 | keyword、tree、vector 各路由在取 `top_k` 之前排除被取代的記憶，`route_mode`、`fallback_used`、`vector_hits` 只依現行候選；`include_superseded` 時逐筆不變。helper 的 `@huggingface/transformers` 4.3.2、`ws` 8.23.3，`tsx` 4.23.16，11 個 Dependabot 警示關閉。**helper 的 lockfile 有變，升級後要重跑 `setup --vector`**；既有向量庫不必重建；沒有 migration |
| v3.2.0 | 決策記憶的演進：取代可撤銷、寫入後提示、`history` 命令（issue-54），開發依賴升級 | 取代自己會被拒絕，改回先前的決定時恢復它；`mark --superseded-by`／`--clear-superseded`；`remember` 列出最多 3 則可能過時的現行記憶（字面比對、不自動標記，`--json` 為 `data.similar`）；召回帶 `supersedes_count`；`memoria history <ref>`。記錄取代時清掉被取代記憶原有的說明文字。`commander` 15、`esbuild` 0.28.2、GitHub Actions v7、`@types/node` 22。沒有 migration，helper 的 lockfile 沒變；部署的 skill 內容有更新，升級後重跑 `setup` |

> 每一版都是「一個小單元 → 驗證 → commit → tag → release」的節奏,向後相容。
>
> ⚠ **這張表是手動維護的,而它曾經漂移**:v1.27.0 / v1.27.1 / v1.28.0 三版都發完了才被下游指出沒進表(§7 backlog 有標 done,表格沒補)。`release.sh publish` 現在會檢查本表是否已有該版本的列,沒有就擋下發版——與 CHANGELOG 區段同樣的守門。

---

## 3. 當前未提交的工作(git status)

> 2026-10-26：`work/ui-concept/` 本機設計原型已移到 repo 外的個人 artifacts 目錄保存，前後 SHA-256 相同，未納入產品提交、npm 或 tar。prepare 已確認乾淨 main 與 origin 同步；此處只記本機未交付項目，最新狀態以 git 為準。
>
> 2026-08-13:無。main 乾淨且與 `origin/main` 同步,v1.25.1 已 tag + release(npm + GitHub Release 皆已確認)。
>
> 2026-07-28:無。main 乾淨且與 `origin/main` 同步,所有交付均已 commit + push,v1.21.1 已 tag + release。
>
> 註:`.serena/project.yml` 已於 `0c0c80b` 隨 Serena 新版 schema(`languages` → `language_servers`)一併提交,不再是長期髒檔;`mcp-memory-libsql.db`(MCP 本機記憶 DB)已加入 `.gitignore`,檔案保留在磁碟但不進版控。

---

## 4. 進行中的主線:記憶機制評估 → 效用回饋迴路

- `docs/memory-mechanism-assessment.md`:四階段盤點(優 6 / 缺 8)。核心結論——**基礎設施 8 分、記憶智能 3 分**;最該補、且不被 blocked 的是「效用回饋」。
- `docs/RFC-utility-feedback.md`:把上述缺點 #2 展開成可落地設計。要點:
  - **不碰 embedding、不新增依賴、不被 blocked**;是語意召回 RFC 的**評測靶場**。
  - 對 `recall()`(CRITICAL blast radius)**純加法**:成功分支 meta 多回一個 `recall_id`,其餘 byte-identical。
  - 訊號 = 重用既有 `tokenCoverage` 算「注入的記憶下一回合有沒有被字面沿用」。
  - **§10 分階段**:Phase 0 spike(驗訊號,不 ship)→ Phase 1 MVP(關聯+持久化+adapter 生產者)→ Phase 2 校準曲線 → Phase 3 行動(ranking/prune/明確回饋)。

---

## 5. 下一步（接續就從這開始）

2026-11-02：v1.36.1 已公開發布，向量庫遇鎖改為等待併入 main，完整 main CI、四平台安裝包及 npm 驗證完成。

2026-11-02：v1.36.0 已公開發布，Antigravity 契約校準、韓文與片假名召回、掃描落後與零效用查詢診斷併入 main，完整 main CI、四平台安裝包及 npm 驗證完成。

2026-10-31：v1.35.1 已公開發布，修正 setup 的受管理區塊比對，完整 main CI、四平台安裝包及 npm 驗證完成。

2026-10-31：v1.35.0 已公開發布，brief 分配與數字修正併入 main，完整 main CI、四平台安裝包及 npm 驗證完成。

2026-10-28：issue-29 已合併且 v1.34.0 已公開發布，兩輪獨立審查、完整 main CI、四平台安裝包及 npm 驗證完成。接續以升級後 host 連結的實際使用回饋為主。

2026-10-26：issue-30 已合併且 v1.33.0 已公開發布，產品／文件審查、完整 main CI、四平台安裝包及 npm 驗證完成。接續以真實 UI 使用回饋為主；以下保留過往主線的交接歷史。

> **2026-08-09 更新:以「把 Memoria 當成 coding agent 的永久記憶」視角盤點,產出 issue-4 與 issue-5 兩份規格;issue-4 當日拍板並全數交付。**
>
> 盤點結論:**記憶能力已到位,缺的是介面**。`core/` 的召回/寫入/UFL 回報全齊、HTTP 與 SDK 也都有出口,但 CLI 註冊的 17 個命令裡**沒有讀取路徑**。在本機採用的 skill 型整合下(2026-07-29 拍板:不接 hooks、不裝 service),agent 手上只有 bash——要召回一次記憶得先起 server 或臨時寫 Node script,結果是記憶寫得進去、讀不回來,UFL 的 explicit 訊號也沒有入口。
>
> **issue-4 已交付**(`docs/issues/issue-4/`,Phase 1–2,commits `663242f` + `8d8ac0a`):新增 `recall` / `remember` / `feedback` / `brief` 四個命令 + `scripts/test-cli-memory.sh`(CI core 群組)。`remember` 寫單則原子筆記(synthetic session + 一個 DecisionMade/SkillLearned event,provenance `cli_note`),id 為內容指紋故重跑冪等;`brief` 把高價值記憶編譯成 `<knowledge>/BRIEF.md`,`CLAUDE.md` 以 `@knowledge/BRIEF.md` 引入即得開場注入。`recall()` 與既有 `remember()` 邏輯零變更。**過程中發現兩件事(R1/R4,見該 issue README)**:`INSERT OR REPLACE` 會在 `recall_fts` 留重複列(既有 bug,`sync` 路徑未修,見下表);adaptive gate 跳過的短查詢不發 `recall_id`,`feedback` 對其為 no-op——兩個正確行為疊起來會靜默吃掉效用回饋。
>
> **issue-5 亦已交付**(`docs/issues/issue-5/`,Phase 1–3,commit `80e05fc`):migration 14 側表 `memory_attributes` 承載三個標記——`durable`(召回還原時間衰減 + 豁免 stale 裁剪)、`superseded_by`(預設退出召回,`--include-superseded` 為逃生口,資料不刪且 export 不過濾)、`sensitivity='private'`(`export --redact` 對已知實體代稱化)。標記稀疏、消費點先探測表,**未標記的資料庫行為不變**。**assessment 缺點 4／5 至此收斂**。四項實作修正見該 issue R1–R4,其中 R1 最值得記:**「byte-identical」在含 `Date.now()` 的 score 上本來就不成立**(舊版自己連跑兩次 score 也不同),驗收標準已改為「順序/id/relevance/欄位集合嚴格相同 + score 相對誤差 < 1e-5」。
>
> **2026-08-09 收尾:上一版排的三項全部處理完畢**(v1.22.0 / v1.22.1 已發,後續變更在 `[Unreleased]`)。
>
> | 原第 N 項 | 結果 |
> |---|---|
> | 1. 累積真實 recall/outcome 資料 | **工具缺口已補**:`stats` / `GET /v1/telemetry/recall` 新增 `recallRouting.routeUtility`——依 `route_mode` 分組的平均已觀測 utility + 冠亞軍 `uplift`。先前 `routeCounts` 只說各 route 跑幾次、`calibration` 只說 confidence 準不準,**沒有任何欄位回答「哪個 route 召回的記憶比較有用」**。現在剩下的真的只有資料本身(本機目前 4 筆 telemetry、1 筆有 outcome、全是 `hybrid_fallback`,且無 `vector` 資料——vector 需要 `LIBSQL_URL`)。 |
> | 2. `recall_fts` 重複列 | **已修**(issue-6 / v1.22.1) |
> | 3. 發版 | **已發**(v1.22.0 + v1.22.1) |
> | 4. 工程債 | **純函式直測已補**(`scripts/test-pure-functions.sh`,43 個斷言,tsx driver,已進 CI core 群組)。**`repo-facade` 抽取維持不做**——原文寫的是「下次動 repo 邏輯時可抽」,屬條件觸發;目前沒有動 repo 邏輯,為行數而重構不划算(`memoria.ts` 現 1,251 行)。 |
> | 5. 待拍板 `RELEASE_TAG_PATTERN` | **已拍板:不放寬**(2026-08-09)。`repo sync` 維持只對 semver tag 自動產 release 摘要;非 semver 仍可用 `repo summarize --tag` 明示觸發(issue-3 已修好它的範圍邊界)。逃生口既然存在,自動化的價值不足以換取「每個日期 tag 都生成 pending 摘要」的量。**此項就此關閉。** |
>
> 現在的排序:
>
> 1. **累積真實 recall/outcome 資料**——現在是**唯一**卡在「需要時間與實際使用」而非工程的項目。日常用 `recall` / `feedback`(skill 型部署也可以了),想比較語意 vs 字面就要另外設 `LIBSQL_URL` 並實際下 `--mode vector`;夠了就看 `stats` 的 `route_utility`。**判讀時看 per-route `n`**——uplift 在 n 個位數時沒有意義。
> 2. **工程債(非急件)**:`repo-facade` 抽取(等下次動 repo 邏輯一併做)。
> 3. (無待拍板事項)
>
> 以下為歷史紀錄,保留備查。

> **2026-07-28 更新:上一版排的第 1 項(真實 repo 試用)已完成**——閉環全通,並直接產出 issue-2(v1.21.0)與 issue-3(v1.21.1)兩批交付。試用對象為 Memoria 自身 + 一個外部私有 repo;**外部 repo 的名稱/路徑/tag 命名一律不寫入版控文件**(統一用 external-repo 代稱),UFL/promotion 的試用資料在使用者的 `~/.memoria`,不在本 repo。
>
> 現在的排序:
>
> 1. **累積真實 recall/outcome 資料**:adapter + vector 模式日常使用,累積夠了用 `route_mode` 分組比較 utility uplift,客觀回答「語意召回是否勝過字面」。標尺(UFL)與待測物(vector)都已就位,只差資料。
> 2. **工程債(非急件)**:`core/memoria.ts` 因 Git-Aware 新增 9 個 `repo*` 方法而回到約 1,100 行(P4 曾壓到 500),下次動 repo 邏輯時可抽 `core/repo-facade.ts` 由門面委派;另 `effectiveUtility`/`buildCalibration`/`tokenCoverage`/`applyUtilityWeighting` 等純函式目前只被 e2e 間接覆蓋,可比照 `scripts/repo-git-exec-driver.mts` 的 tsx driver 模式補一支直測腳本(不引入測試框架)。
> 3. **待拍板**:`repo sync` 的 `RELEASE_TAG_PATTERN` 是否放寬,讓非 semver tag 也自動產 release 摘要(issue-3 刻意留在範圍外;會讓每個日期 tag 都生成 pending 摘要,量的影響需先評估)。
>
> 以下為歷史紀錄,保留備查。

> **2026-07-07 更新:UFL Phase 0/1/2/3 全數完成**(見 `docs/RFC-utility-feedback.md`)。Phase 1：`recall_id` + Migration 6 + `recordRecallOutcome` + `POST /v1/recall/:id/outcome` + SDK + adapter 回報。Phase 2：`buildCalibration` confidence×utility 校準(`memoria stats`/telemetry,不改 confidence)。**Phase 3(b)**:Migration 7 `memory_utility` per-memory 歸因 + `applyUtilityWeighting` utility-weighted **召回排序**(只降權)+ **prune retention**(stale/consolidate 保留高效用)。**Phase 3(a)**:Migration 8 explicit 累加器 + `effectiveUtility`(explicit 高保真、與 reuse **分開累計永不相加**、存在即凌駕)+ SDK `markRecallUseful`。全數**零觀測即 byte-identical、可回退**。**下一步 = 轉入語意召回評測靶場**(語意 RFC 解 embedding backend 後,用 utility uplift 客觀證明語意勝過字面);或讓資料在實際使用中累積,回看校準曲線與排序/保留效果。以下為 Phase 0 的原始說明,保留備查。

> **2026-07-07 再更新:語意召回 MVP 已 ship**(`docs/RFC-semantic-recall.md` §14,狀態 `phase-1-shipped`)。維護者拍板 embedding backend:本地 `multilingual-e5-small`(spike 5/6,英文 MiniLM 僅 2/6 跨語言全滅)+ libSQL 原生 `F32_BLOB`/`vector_top_k`,沿用 `LIBSQL_URL` 選用 gating。`recall({mode:'vector'})` = lexical floor + RRF 融合,全程 fail-open;重依賴隔離在 `skills/memoria-vector/`(spawn,core 零新增依賴);既有模式 envelope 逐位元一致。**UFL×語意匯合:比較 route_mode 分組的 utility uplift 即可客觀量測語意是否勝過字面**——兩條 RFC 主線正式閉環。下一步:讓真實資料累積,用 uplift 說話;殘餘項(hybrid 融合、語意去重)待資料再議。

**已完成動作:效用回饋迴路 RFC 的 Phase 0 spike**(`docs/RFC-utility-feedback.md` §10)。

- 目標:證明「lexical reuse」訊號**可觀測且有鑑別力**,再決定要不要進 Phase 1。
- 做法(不動 schema、不動 `recall()`、不 ship):adapter 加 `MEMORIA_UTILITY_SHADOW` 開關,inject 時緩衝注入命中,下一回合用 `tokenCoverage` 算 reuseScore,把 `{recallId, top_confidence, reuseScore}` append 成 JSONL,眼看分佈。
- Gate:若每筆 ≈0 或 ≈1 → 停,重設計訊號(改量「下一輪 user prompt 是否延續主題」)。
- 這一步就是本專案一貫的「**先驗證再建造**」紀律(語意 RFC 的 Phase 0 曾靠這個省下 1.5 天)。

> 若不想動這條主線,§7 backlog 有其他可選項。任何一項都維持「單元 → 驗證 → commit → release」節奏,動 symbol 前先 `gitnexus_impact`。

---

## 6. Antigravity 契約校準（2026-11-02 完成）

原本以為只差 transcript 逐行格式，實測 `agy` 1.4.4 後發現 adapter 從未真正運作，v1.17.0 記的「欄位來源、事件名、扁平輸出都正確」不成立：

| 項目 | 舊假設 | 實測 |
|------|--------|------|
| hooks.json | 事件底下用 `matcher`／`hooks` 群組 | `PreInvocation`、`Stop` 要直接列 handler，寫錯整個檔案被丟棄 |
| 事件 | payload 帶 `hook_event_name` | payload 不帶事件名，只能從 `terminationReason`、`invocationNum` 推斷；`PostInvocation` 與 `PreInvocation` 無法區分 |
| 對話 id | `session_id` | `conversationId` |
| 注入 | 扁平 `additionalContext` | `injectSteps`；`additionalContext` 被忽略，`ephemeralMessage` 撐不到工具呼叫後的下一次模型呼叫，`systemMessage` 才撐得過 |
| 使用者訊息 | 從 transcript 讀 | payload 的 `lastUserInput` |
| transcript | Claude Code 的 `message.content` | `USER_INPUT`、`PLANNER_RESPONSE` 等 step；長回答在 `transcript.jsonl` 約 3000 字被截斷且無標記，完整內容在 `transcript_full.jsonl` |

驗收方式：以隔離的 `.agents/hooks.json` 接內建範本跑真實 `agy`，一輪含工具呼叫的對話得到 `Pre#0 Pre#1 Stop`，只 recall 一次，模型答出種子記憶，回合寫入一筆，UFL 回報 reuse。契約來源是 `agy` 執行檔內嵌的 hooks 文件與實際擷取的 payload；本機依既有決策仍不接 hook。

---

## 7. Backlog（依價值排序,狀態如實）

> 2026-07-06 補充:全 repo 工程體檢產出一份**按性價比排序的改進交辦清單**(P1–P10,含證據行號與驗收條件),見 `docs/HANDOVER-improvements.md`。其中 P6 = 下表 UFL(同一件事),C4/D2 亦已涵蓋。

| 代號 | 項目 | 狀態 | 備註 |
|------|------|------|------|
| — | **一次 setup 完成安裝接線與語意召回** | **`done`**（2026-10-23） | [issue-28](issues/issue-28/README.md)：整合互動選擇、持久資料位置（`install.json`、`global-config` 優先序）、Codex／Claude skill 與共用 `AGENTS.md`／`CLAUDE.md` 受管理區塊接線、brief、本地模型暖機、全量向量 ingest 與空庫隔離驗證。`SCN-001`～`SCN-014` 全數通過，並以 `MEMORIA_EMBED_PROVIDER=local` 完成真實本地模型跨語言召回實測。 |
| — | **向量層覆蓋率讀數** | `planned`(2026-08-25) | 已展開為 `docs/issues/issue-18/`(驗收條件已核准,未實作)。覆蓋不足是靜默的,且已發生兩次:issue-7 前 payload 縮水到 10 個 session 只涵蓋 3 個;2026-08-13 一筆新記憶的 node 建了但沒 ingest,語意召回查不到它 11 天,零訊號。收在 `doctor`(issue-12 已有 `inspectVectorLayer()`)而非 `stats`(純 SQLite,加 libSQL 讀取會把 Small 變 Medium)。**注意**:量 `memoria_vectors` 一律要加 `NOT INDEXED`——不加會回 0,那是 stock sqlite3 誤用 libSQL 向量索引的假象,曾據此誤判成「向量庫是空的」 |
| — | **記憶改為可執行約束的形狀** | `experiment`(2026-08-25) | 目前 event content 只有 `decision`/`rationale`/`impact_level`,是給人讀的會議紀錄格式;agent 需要的是「管哪個範圍、違反的症狀、怎麼自檢」。**刻意不先加欄位**:issue-17 的根因正是 `impact_level` 沒有任何機制強迫填寫,於是兩條寫入路徑各自硬寫常數;直接加 `failure_mode`/`symptom`/`self_check` 會在一年後得到三個新的 `impact_level`。改為先用既有的 `memory_attributes.note` 做實驗——2026-08-25 已替 5 則 pinned 記憶補上「範圍/症狀/自檢」,issue-18 的 AC-4 讓它在 brief 顯示得到。**重估判準**:那段文字有沒有真的改變過 agent 的行為?有才值得升格成欄位並設計填寫的強制點 |
| — | **feedback 迴圈的結構性衰減** | `deferred`(2026-08-25,**有重估判準**) | 現況 60 筆 recall telemetry 只有 4 筆 explicit outcome,其中 1 筆還是調查時手動補的;校準曲線建不起來(`scoped=1`)。診斷正確——CLAUDE.md 要求「用到了就回報」,但那個動作被安排在 agent 已經拿到價值之後,是最不可能執行的時刻。**但延後,因為它的價值剛被 issue-17 削弱**:「重要記憶不被輪替」已改由 `retention='durable'` 的明示標記承擔(pinned 區),比累積效用便宜且可解釋,UFL 的排序角色因此縮水成 tiebreaker。另外**負向路徑其實沒有衰減**——2026-08-24 發現一筆記憶過期時,回報是透過 `remember --supersedes` 完成的,糾正的動機天然存在。**重估判準**:pinned 運作一段時間後,若它已解決「重要記憶留在 context」,UFL 只需要活著、不需要被餵飽;要投資前先讓 `routeUtility` 累積到足以回答「語意是否勝過字面」 |
| **UFL** | 召回效用回饋迴路 | **`done`**(2026-07-07) | Phase 0–3 全數 ship:recall_id / outcome 寫回 / per-memory 歸因 / 校準 / utility-weighted 排序與保留 / explicit 回饋。見 `docs/RFC-utility-feedback.md` |
| E2/E3/F | 語意召回(vector mode + embedding) | **`done` MVP**(2026-07-07) | 解鎖:本地 e5 + libSQL 原生向量,選用、fail-open。殘餘(hybrid 融合、語意去重)待 uplift 資料。見 `docs/RFC-semantic-recall.md` §14 |
| — | **Agent-Native 記憶介面** | **`done`**(2026-08-09) | `recall`/`remember`/`feedback`/`brief` 四個 CLI 命令 + `test-cli-memory.sh`。見 `docs/issues/issue-4/`(Phase 1–2 全交付,零 schema 變更,未發版) |
| D5 | 矛盾偵測(B supersedes A) | **`done`**(2026-08-09) | 評估文件缺點 #5。`docs/issues/issue-5/` Phase 2 交付:**只做明示 `--supersedes`,自動語意判斷仍在範圍外**(需語意召回實測資料才判斷得準門檻)。同 issue 併交 durable 衰減/裁剪豁免(缺點 #4 的殘餘)與 `sensitivity`/`export --redact` |
| — | **用資料評測語意 vs 字面** | `next`(**工具已備齊,只差資料**) | 讀數已於 2026-08-09 補上:`stats` / telemetry 的 `recallRouting.routeUtility`(依 route 分組平均 utility + 冠亞軍 uplift,兩種 route 都有 outcome 才給 `best`)。剩下的是使用量——要比較語意就得設 `LIBSQL_URL` 並實際下 `--mode vector`;判讀看 per-route `n` |
| — | **`recall_fts` 重複列**(既有 bug) | **`done`**(2026-08-09) | `importSession` 用 `INSERT OR REPLACE`,REPLACE 的隱式 DELETE 不觸發 FTS delete trigger → 以相同 id 重複 `sync` 會讓同一筆命中翻倍。issue-4 R1 發現,`docs/issues/issue-6/` 修復:兩個語句改真正的 upsert(`ON CONFLICT(id) DO UPDATE`,走 UPDATE trigger)+ migration 15 重建既有索引。**未採用當初推測的 trigger 修法**——寫入端修比 schema 端修簡單且對任何寫入者都成立 |
| D2 | tree recall O(N) → 建索引 | `idea`(2026-08-10 補實測) | `recallTree` 把 `memory_nodes` **整表**載進 JS 再評分(`recall.ts` 的 `allNodes`,無 LIMIT)。**主要成本是記憶體不是延遲**——10k sessions / 20k nodes 時單次召回 heap +46MB、rss 219MB(對照 keyword +1MB / 95MB);延遲 median 1k=8.9ms、10k=75.8ms,線性。⚠ **不能直接在 SQL 加 LIMIT**:現行語意是「掃全部→算分→取 top-k」,加 LIMIT 會變成「任取 N 筆再評分」而漏掉最相關的——要正確地限就得先有可排序索引,這才是本項叫「建索引」而非「加 limit」的原因。既有緩解:帶 `--project`/`--scope` 時 `buildScopeClause` 已在 SQL 層過濾,可大幅縮小載入量。附帶:**keyword 有 LIMIT 但延遲一樣線性成長**(2.4→21.2ms)——LIMIT 限回傳筆數,不限 bm25 的掃描量。**⚠ 動工前先問「tree 模式值不值得優化」**:`scoreNode`(`recall.ts:71`)做的是 title/summary 的 token 包含比對 × 時間衰減,與 `recall_fts` 高度重疊——最可能的答案是「別為 tree 另建索引,改讓它重用 FTS」,但那會變更 tree 的召回語意(節點層級的樹狀推理,`reasoning_path` 是它獨有的產出)。所以這不是純效能重構,而是**先決定 tree 該留還是該退場**;判斷依據是 `stats.recallRouting.routeUtility` 的實際資料(tree 的 mean utility 若長期輸給 hybrid/vector,退場比優化划算)。**先用起來拿資料,再決定要不要做這一項** |
| D3 | 手改衍生 summary 後 re-index staleness | `idea` | 正確性:SQLite/markdown/FTS 可能漂移 |
| D4 | `time_window` parser 只支援 `P<n>D` | `idea` | 只解析天;可擴 ISO duration |
| C4 | opencode adapter e2e 測試 | `idea` | 測試覆蓋缺口(其餘三個 adapter 已有 e2e) |
| — | **vector helper 無並行上限** | `planned`(2026-08-10) | 已展開為 `docs/issues/issue-8/`(**待評估**)。`recallVector` 每次呼叫就 spawn 一個 helper,**無 semaphore/佇列/池化**;實測單行程峰值 **RSS 624MB、CPU 2.2s(約 1.8 核)**,對照純字面召回整個 CLI 只要 74MB/0.08s。並行時線性疊加——4 個並行召回即 ~2.4GB + 需要 7.2 核。**規格前提已於 2026-08-10 修正**(原本以 8GB/4 核推估,實測該主機至少 32GB,因此本項降級為理論缺口)。timeout 有正確 SIGKILL、整條路徑 fail-open,**缺的只有並行閘門**。傾向「閘門 + 超限降級 + telemetry」;根治方案(長駐 helper)是 RFC §14.1 當初刻意放棄的,代價需再評估 |
| — | **vector helper 不入 npm 包** | **`done`**(v1.23.1) | helper 的 `.mjs` + package.json 納入 `files`(node_modules 不入,包 1.20→1.22MB)→ 全域安裝的 `resolveHelperScript()` 解析得到,不再需要 `MEMORIA_VECTOR_RECALL_CMD`;helper 依賴仍為明示 opt-in(`cd .../skills/memoria-vector && npm install`)。`test-npm-install.sh` 釘住路徑與「不含 node_modules」 |
| — | **`brief` 漏過濾 supersede** | **`done`**(v1.25.1) | `queryBrief` 的決策查詢與 UFL 區塊都沒查 `memory_attributes`。嚴重度高於一般漏過濾:`BRIEF.md` 是唯一自動載入的檔案,舊說法與更正並列且無標記。**兩處都在取 topK 之前過濾**(SQL 層 / slice 之前),否則筆數會少給。`test-memory-attributes.sh` (C) 加斷言,已對修正前的 build 驗證會紅 |
| — | **release tarball 不含 vector helper** | **`done`**(v1.26.0) | 已展開為 [issue-10](issues/issue-10/README.md)。`package-release-artifacts.sh:47` 只複製 `memoria-memory-sync`——**v1.23.1 修的是 npm 那半邊,tarball 這半邊維持原狀**,症狀完全相同:`resolveHelperScript()` 回 null → `status:'unavailable'` → fail-open 退回字面召回,無錯誤無警告。`test-no-clone-install.sh` 完全沒提到 vector,補斷言是防復發的必要條件 |
| — | **helper 的 transformers 分類錯邊** | **`done`**(2026-08-13,**採方案 D**) | 分類**不動**——移進 `dependencies` 與 helper 自述的存在理由(「Deliberately OUTSIDE Memoria's core dependencies」)相衝突,`optionalDependencies` 只是把陷阱從 `--omit=dev` 換名成 `--omit=optional`。**解法是可見性而非搬家**:錯誤訊息點名 `--omit=dev` / `NODE_ENV=production` 是最常見成因(舊訊息叫人「run npm install」,對剛用 `--omit=dev` 跑完而且成功的人來說像自相矛盾),README 加 callout,`doctor` 那半邊 v1.26.0 已交付。原始 backlog 敘述如下 | 已展開為 [issue-11](issues/issue-11/README.md)。`@huggingface/transformers` 在 devDependencies,但 `embed.mjs` 的預設 provider 就是 `local` 且執行期動態 import 它 → `npm install --omit=dev` / `NODE_ENV=production` 裝出跑不動的 helper。**有明確錯誤訊息,不是靜默失效**,故低於 issue-10 一級。四個候選方案(移 deps / optionalDeps / 只改文件 / 只改文件+doctor 檢查)各有代價——~850MB 不是每個使用者都該付,需拍板 |
| — | **doctor 不檢查向量層** | **`done`**(v1.26.0) | 已展開為 [issue-12](issues/issue-12/README.md)。`doctor.ts:28-35` 六項全是路徑存在性,issue-10/11 兩種失效沒有任何指令會說出來。**實作時的界線**:opt-in 未啟用 ≠ 不健康——`ok` 是 `checks.every()`,把「沒設 `LIBSQL_URL`」算成失敗會讓所有沒用語意召回的人拿到紅燈,那比不檢查更糟(同 issue-7 R1 對 `verify` 的判斷) |
| — | **HTTP 缺 `/v1/brief`** | **第一階段 `done`**(v1.27.0);**第二階段 `--server` `planned`,理由已改** | 第一階段發版後實接推翻了「端點齊全就夠」——**agent 打的是 CLI 指令不是 HTTP**(使用者 `CLAUDE.md` 直接寫 `memoria recall "<查詢>"`),所以 sidecar 仍需一個 CLI→HTTP 的 shim,而那個 shim 得重寫 `recall` 的輸出渲染(`recall.ts:55-77` 的標頭／版面／`recall_id:` 尾行)。那正是第一階段為 `brief` 刻意避開的「repo 外的第二實作」,只是換到 agent 讀最頻繁的 `recall` 身上。⚠ **需求是「渲染所有權留在 Memoria」,`--server` 只是形狀**——任何能讓 CLI 維持唯一渲染者的做法都成立(含比旗標更小的,例如讓 `recall` 認得一個 endpoint 環境變數)。下游最初附帶的兩個理由都已被實測推翻:(a) 免 ABI 配對——`cli.ts:5` → `core/index.js` → `db/connection.ts:1` 是頂層 import,加旗標改不了,要延遲載入才行;(b) 縮小 image——better-sqlite3 只有 **12M**,而 `skills/memoria-vector/node_modules` 是 **852M**(`onnxruntime-node` 513M / `@huggingface/transformers` 146M / `onnxruntime-web` 130M,本機與下游量測一致)。**雙方原本都猜大頭是 transformers,錯的。** image 的縮減來自語意召回搬到 sidecar 側,與 `--server` 怎麼做無關 | 已展開為 [issue-13](issues/issue-13/README.md)。sidecar 部署不成立的兩個缺口:無 brief 端點 + 主命令一律直開本地 SQLite(`src/` 內查無 `--server`)。**feedback 不缺**(`server.ts:343` 的 `/v1/recall/:id/outcome`,只是命名與 CLI 不一致)。建議拆兩段:先做 `/v1/brief`(`queryBrief`/`renderBrief` 已是純函式,包 handler 即可,但要決定回傳 JSON 或 markdown、以及**不該寫檔**),`--server` 另議——那動到每個命令的執行模型與 `latency_ms` 的意義 |
| — | **中文片語拿到連續子字串語意** | **`done`**(2026-08-17,未發版) | 已展開為 [issue-16](issues/issue-16/README.md),是 issue-15 的直接延續。`記憶`→5 筆、`召回`→3 筆,但 `記憶召回`→**0 筆**,而 `memory recall`→3 筆。成因兩層疊加:(a) 4 字查詢產出的 3-gram 全是跨詞邊界的垃圾(`記憶召`/`憶召回`),承載語意的 2 字詞在 trigram 索引上結構性不可達;(b) `queryRecallLike`(`recall.ts:523`)比對的是**整個原始查詢字串**而非 token,所以救援網本身也是逐字的。修法是 LIKE fallback 改對 token 做 OR。⚠ **動工前要量精確度**——LIKE 路徑沒有 bm25(`ORDER BY timestamp DESC`),OR 放寬可能撈回「時間近但不相關」的列;issue-15 的教訓正是這類要量不要推 |
| — | **自然語言中文查詢召不回** | **`done`**(2026-08-14) | 已展開為 [issue-15](issues/issue-15/README.md)。`TOKEN_SPLIT_PATTERN` 保留全部 CJK 字元且中文無空白,**一整句問句 tokenize 後是一個 token**,然後被要求整句逐字出現。實測使用者真實 `~/.memoria`:`精準停`/`一律用` 各 2 筆(連續子字串,trigram FTS 本來就行),但 `停止伺服器行程要注意什麼` **0 筆**;`語意召回的 helper 裝在哪裡` 的 3 筆是 `helper` 帶來的,不是中文。**不是索引能力問題**——`recall_fts` 用 trigram,有能力,是我們餵整句給它。issue-9 記過同一個 tokenizer 行為但把後果侷限在 confidence,實際上也吃掉召回。⚠ **影響本 repo 使用者的日常路徑**(`CLAUDE.md` 要 agent 打自然語言中文查詢),目前只有 opt-in 的 vector 模式救得回來。動工前有 5 項待決(切分策略/精確度代價/與 issue-9 的 confidence 耦合/只改查詢端或連索引/既有純函式測試預期) |
| — | **`db_integrity` 誤報且不可診斷** | **`done`**(v1.27.1) | 已展開為 [issue-14](issues/issue-14/README.md)。下游正式環境 `/v1/health` 穩定 `ok:false`,16 項只有 `db_integrity` 失敗,但同檔案新連線 `quick_check` 回 `ok`(單列、非 undefined、非錯誤字串)。**根因未定位**:本機依 server 形狀(長生命週期 readonly + 另一條 rw,`journal_mode=delete`)跑 idle/持鎖/commit 後/DDL 後/25k 列成長五種情境,**全部 ok**,pooled 連線假設單獨不成立;未排除的是多行程。⚠ 本 issue 修的是**可診斷性不是誤報**——`verify.ts:82-84` 的失敗訊息是常數字串,把實際值丟掉,且 `.get()` 回 `undefined` 時與真正損壞不可分辨 |
| — | **promotion 不建 memory_node** | **`done`**(issue-7) | 促升後於呼叫端建索引(不進 `promoteSummary` 的 transaction,best-effort)。實測成本 ~3ms/session 且不隨語料成長。同一成因的 `tree` 缺口一併修復。覆蓋率改由 `stats.memoryIndex` 呈現——**不放 `verify`**:`VerifyStatus` 無 `warn`、`ok` 要求全 pass,而 `health()` 也呼叫它,索引落後會讓 `/v1/health` 變不健康(見 issue-7 R1) |

---

## 8. 開發 SOP 速查（別踩雷）

- **改 symbol 前**:`gitnexus_impact({target, direction:'upstream'})`,HIGH/CRITICAL 要先示警;**commit 前** `gitnexus_detect_changes`。
- **DB 生命週期**:每條開 DB 的路徑都要 `try/finally` 關;schema 改動走 migration(guarded `PRAGMA table_info`),舊 DB 要可讀。
- **邊界驗證**:`unknown` → Zod parse,別在核心深處驗。
- **不擅自加工具**(linter/formatter/test framework/runtime dep);不改 CLI 命令名(agent 契約)。
- **測試**:新的純函式/模組測試寫成 `tests/**/*.test.ts`(Node 內建 `node:test`,`pnpm run test:unit`);跨程序、打包、安裝與非侵入契約仍是 `scripts/test-*.sh`,順序照 `.github/workflows/ci.yml`。最常跑:
  `test-smoke.sh` → `test-migrations.sh` → adapter 三支 → `test-http-api.sh`。
- **DoD**:`pnpm run check` 過 → `pnpm run build` + `node dist/cli.mjs --help` → `pnpm run test:unit` 過 → 相關 `test-*.sh` 過 → 觸及 shell 過 `bash -n`。
- **Release SOP 是兩個命令,其餘由腳本執行**:`pnpm run release:prepare <level>` → 手動編 CHANGELOG → `pnpm run release:publish`。細節在 `scripts/release.sh`,**不要回去手打 git 指令**。`publish` 的守門每一條都對應一次真實踩雷:只有 bump 檔案可以是髒的(否則 release commit 會吞掉未提交的功能)、`build` 先於 `docs-check`、annotated tag 且明示推 ref(`--follow-tags` 只推 annotated,lightweight 會被**靜默略過**——push 成功、main 更新、workflow 從未觸發、輸出毫無跡象)、workflow 必須在 2 分鐘內出現、對**下載回來的**產物再跑一次 parity、最後才以帶版本的 `npm view @raybird.chen/memoria@<版本>` 輪詢 npm（最多 15 分鐘；`latest` 在 publish 後幾分鐘內仍指向上一版，v1.30.0 就因此在發版成功後誤報失敗，issue-24；原本上限 5 分鐘，v2.0.0 的 registry 在 publish 後約 7 分 45 秒才查得到，issue-49）。2026-08-13 發 v1.25.1 踩過那個 tag 雷,**成因是 `bump-version.mjs` 印出的 next steps 自己就是壞組合**,而 `RELEASE.md` 寫的是對的——照著剛跑完的腳本輸出做,比翻文件自然。現在 `bump-version.mjs` 不再印任何發版指令,沒有第二份可以跟腳本矛盾。
- **發版只在 Linux 打包一次**(2026-12-30,issue-55):安裝包是 `memoria-v<版本>.tar.gz`,不分平台、不含 `node_modules`。macOS 的安裝測試在獨立的 `macos.yml`(issue-56),只在安裝相關檔案變更、每週一或手動時執行;它和 CI 都不會擋下發版,所以執行 `release:publish` 前兩個結果都要看,命令在 `RELEASE.md`。v3.2.0 以前是四個平台各打包一次,macOS 機器不足就會卡住發版。
- **兩條交付路徑不得各自維護清單**(2026-08-13,issue-10 的結構性修正):npm(`package.json` 的 `files`)與 tarball(`package-release-artifacts.sh`)是兩份獨立清單,先前沒有交叉檢查,於是 v1.23.1 只動了其中一份,同一個缺陷在另一條路徑上活了三個版本。`scripts/check-delivery-parity.mjs` 現在**從 `npm pack --dry-run --json` 推導**(npm 自己的答案,不是重寫它的 glob 語意),每個 packed 路徑要嘛在 tarball、要嘛在 `DELIVERED_ELSEWHERE` 連同理由被列出,否則 build 失敗。**新增交付檔案時不要回頭去手動列白名單**——那正是被取代掉的東西。
- **helper 的執行契約有版控外的下游**(2026-08-13):一個下游容器化部署(代稱 **downstream-cli-container**,**細節不入版控文件**)把 `skills/memoria-vector` 打進自己的 image。⚠ 已知**兩個**下游容器部署,形態相反,代稱要分清:`downstream-cli-container`(agent 打 CLI、自帶 helper)與 `downstream-http-sidecar`(純 HTTP client、不需要 CLI 或 `MEMORIA_HOME`;它的 memoria 容器有設 `LIBSQL_URL`,以 `MEMORIA_VECTOR_RECALL_CMD` 接上自己寫的 ingest／recall 腳本做語意召回,不用本 repo 的 `vector-ingest`／`vector-recall`。2026-12-09 更正:先前這裡寫「未設 `LIBSQL_URL`、一直是純字面召回」,是 2026-08 的舊紀錄)。本條只涉及前者。

  ｜ **兩個下游都已在 v2.0.0 上運作**(2026-12-09,由下游各自回報並在容器內查證 `node --version`、`memoria --version`):
    - `downstream-cli-container`:映像的 Node 從 18 換成 24,只支援 Memoria 2.x(1.x 的 `better-sqlite3` 沒有 Node 24 的 prebuild),原本 v1.28.1 的資料未經遷移直接由 2.0.0 讀取。它走本 repo 的 `vector-ingest`,所以向量庫已切成 WAL。
    - `downstream-http-sidecar`:Node 22.23.5。它自己的 ingest 原本借用套件裡的 `better-sqlite3`,升級時改成 `node:sqlite`。它用自己的腳本,所以 2.0.0 的 WAL 切換與小庫精確掃描不作用在它身上,向量庫維持 rollback journal 是它的選擇。
    - 下游回報的坑:驗證 1.x 部署的原生模組與 Node 是否相容時,`memoria --version` 不開資料庫,不相容也回 0;要用 `init`、`stats` 這類會開資料庫的命令才驗得出來。動 `resolveHelperScript()` 的解析順序,或 helper 的 stdin/stdout 契約,會波及它——那些是跨 repo 的隱性介面,本 repo 的測試涵蓋不到。改動時要在 CHANGELOG 明寫。

  ⚠ **helper 的檔案路徑本身也已經是事實上的契約**(2026-08-17 得知):該下游的 compose 把 `MEMORIA_VECTOR_RECALL_CMD` 寫成 npm 全域安裝下的**完整絕對路徑**(`…/node_modules/@raybird.chen/memoria/skills/memoria-vector/vector-recall.mjs`)。所以**搬動 helper 位置對他們是靜默失效**——CLI 照跑、`recall` 照回、只是永遠退回非語意路徑,沒有任何錯誤訊息。那是他們寫死路徑的選擇、他們自己的風險,但這是「動了會弄壞別人而且對方不會立刻知道」的少數幾件事之一,**要動就先知會**。
  ｜ 反過來,v1.28.1 的 helper 契約在他們那條路徑上是**實際驗過**而非「沒觸發」:14 項閘門全過,含 `route_mode=hybrid_vector`、唯讀掛載、非特權使用者、以及 `better-sqlite3` 的 ABI prebuild(Node 18.20.8 對 18.20.4,同 major)。
  ｜ **issue-25（2026-10-21）改了 helper 的依賴載入順序**：helper 腳本位置與 stdin/stdout 契約都沒動，依賴改經 `skills/memoria-vector/deps.mjs` 載入。
    - 旁邊有 `node_modules` 時照舊載入，模型快取位置也不變。該下游自帶 `node_modules`，所以走的是這條。
    - 旁邊沒有時，才去找 `${XDG_CACHE_HOME:-~/.cache}/memoria/vector/<package-lock.json 雜湊>/`（由 `setup --vector` 安裝）。
    - sibling 路徑刻意不依賴 `homedir()` 與快取目錄，以符合唯讀掛載、非特權使用者的情境（審查 1ffc3a2 S-3）。
    - 依本條規定，含這項變更的版本發版時 CHANGELOG 要寫明。
- **`.serena/project.yml` 隨 Serena schema 升級才提交**(2026-07-27 起);`mcp-memory-libsql.db` 等 MCP/執行期產物一律不進版控(已在 `.gitignore`)。
- **版控文件不得含外部 repo 的名稱/路徑/tag 命名**(2026-07-28 起):實測案例一律用代稱(如 external-repo、`nightly-<date>`),量化數據(commits/bytes/score)可留。本 repo 是公開的,issue 文件與 CHANGELOG 都會被讀到。
