# Issue 51 實作計畫：一般模式 HTTP API 擋下瀏覽器的跨來源請求與 DNS rebinding

## 前置分析與設計方案

### 1. 現況摘要（2026-12-11 實查）

細節見 [README.md](./README.md#調查結果)。與設計直接相關的四點：

- `createServer(core)`（`src/server.ts`）的 handler 依序比對 method 與 pathname，請求進來後沒有任何共用的前置檢查。加檢查只需要在路由比對之前插入一段，不必改各端點。
- 讀 body 的端點經 `readValidatedBody()` 或 `readBody()`，兩者都不看 `Content-Type`；`/v1/wiki/build` 與 `.../dismiss` 不讀 body。
- repo 內呼叫端：有 body 的 POST 都送 `application/json`，沒有呼叫端送 `Origin`，Host 都是 `localhost` 或 `127.0.0.1` 加 port。步驟 1（2026-12-11）實測 Node 內建 `fetch` 在 22.16.0 與 22.20.0 都不送 `Origin`。
- 綁定位址由 issue-50 決定；本 issue 的 Host 檢查需要它（TBD-2）。

### 2. 候選做法與取捨

本 issue 是 Medium，依 `docs/AGENTS.md` 不建立 `technical-analysis.md`，方案取捨寫在這裡與 README 的待確認事項。下面三項防護彼此獨立，可以各自採用：

| 防護 | 擋得住 | 擋不住 | 相容性代價 | 對應 |
|---|---|---|---|---|
| 拒絕帶 `Origin` 的請求 | 瀏覽器的跨來源寫入：fetch、表單、沒有 body 的 POST（前提是瀏覽器會送 `Origin`，步驟 1 確認） | DNS rebinding 下的同源 GET（瀏覽器不會對同源 GET 送 `Origin`） | 送 `Origin` 的非瀏覽器呼叫端會被擋；repo 內沒有 | TBD-1 |
| 檢查 `Host` 是本機名稱 | DNS rebinding 的讀與寫 | 不是 DNS rebinding 的一般跨來源請求（Host 是 `localhost`） | 以服務名稱連入的容器部署會被擋，所以建議只在綁 loopback 時檢查 | TBD-2 |
| 有 body 的 POST 要求 `application/json` | 所有不經 preflight 的跨來源寫入（伺服器不回應 CORS，preflight 一定失敗） | 沒有 body 的 POST（`/v1/wiki/build`、`.../dismiss`）；DNS rebinding 的 GET | 送其他 Content-Type 的呼叫端會被擋；下游未知 | TBD-3 |

各防護缺的那一塊由另一項補上，所以建議組合是 Origin 加 Host，Content-Type 視 TBD-4 加為第二層。

不採用的方向（YAGNI）：
- token 認證：要改所有呼叫端與部署設定，超出「擋瀏覽器」的需要。
- 開放 CORS 白名單：沒有瀏覽器呼叫端需要讀回應。
- 依賴瀏覽器的 Private Network Access 或 Local Network Access：各瀏覽器版本行為不一，不能當作伺服器端的保證。

### 3. 設計方案（2026-12-11 核准：TBD-1～TBD-3、TBD-5 照建議定案）

- **純函式 `checkRequest`**：
  - 輸入：method、`Origin`、`Host`、`Content-Type`、是否有 body、綁定位址是否為 loopback。
  - 輸出：放行，或 `{status, error}`。
  - 規則：帶 `Origin` 一律拒絕（TBD-1 (a)）；綁在 loopback 時 Host 只接受本機名稱加 port，沒有 Host 放行（TBD-2 (a)）；有 body 的 POST 要求 `application/json`（TBD-3 (b)）。
  - NOTE（2026-12-11，TBD-9、TBD-10）：Host 規則改為只比對名稱、不比對埠號，另接受實際綁定的位址；見步驟 6。
  - 放在 `src/server.ts` 或旁邊的小模組，不進 `src/core/`。
- **在 `createServer` 的路由比對前呼叫**：
  - Origin 與 Host 不需要 body，在讀 body 前判斷。
  - Content-Type 規則需要知道有沒有 body：以 `Content-Length` 或 `Transfer-Encoding` 判斷，避免為了判斷而先讀 body。
  - 被拒時以既有 `sendError()` 回應（TBD-5），不呼叫 core。
- **綁定位址**：`createServer` 需要知道是否綁在 loopback。issue-50 的 `startServer` 已解析位址，傳一個布林或位址給 `createServer` 即可。`scripts/ui-http-driver.mts` 等直接呼叫 `startServer` 的地方依 GitNexus impact 結果調整。

### 4. 相容性影響

- **repo 內**：依盤點不受影響（SCN-005）。
  - 3 個沒有 body、沒有 Content-Type 的測試呼叫，在建議的 TBD-3 (b) 下放行；採 (c) 時要改這 3 處，等於改了既有測試。
  - 步驟 1 已確認 Node `fetch` 不自動加 `Origin`（2026-12-11），TBD-1 的前提成立。
- **`downstream-http-sidecar`**：依 TBD-4（2026-12-11 協調者檢視原始碼）不受影響：
  - 它以服務名稱連入，但綁在非 loopback，TBD-2 (a) 下不檢查 Host。
  - 有 body 的請求送 `application/json`，TBD-3 (b) 放行；沒有 body 的請求不帶 Content-Type，也放行。
  - 沒有瀏覽器端程式直接呼叫，原始碼不設定 `Origin`；它用 `fetch` 送的 GET `/v1/health` 不會被自動加上 `Origin`（步驟 1 以相同寫法重現確認）。
- **其他使用者自寫的整合**：自行加 `Origin`，或送非 JSON Content-Type 的呼叫端會被拒。由 CHANGELOG 的 Breaking 段落說明（SCN-009）。

### 5. 使用方式對照

| 情境 | 變更前 | 變更後 |
|---|---|---|
| SDK、adapter、hooks | 正常 | 不變 |
| `curl -X POST ... -H 'Content-Type: application/json' -d '{...}'` | 200 | 不變 |
| 瀏覽器網頁對 `http://localhost:3917` 送 `text/plain` POST | 200，寫入記憶 | 403，不執行 |
| DNS rebinding 後以攻擊者網域讀 `/v1/brief` | 200，讀得到記憶 | 403（綁在 loopback 時） |
| `ssh -L 9000:localhost:3917` 後以 `http://localhost:9000` 連線 | 200 | 不變（TBD-9；步驟 6 之前會是 403） |
| `serve --host 127.0.0.2` 後連它印出的 `http://127.0.0.2:3917` | 200 | 不變（TBD-10；步驟 6 之前會是 403） |
| 容器內以 `http://memoria:3917` 連入（`--host 0.0.0.0`） | 200 | 不變（依 TBD-2 (a)） |

## 風險與首要驗證

引用 [README.md](./README.md#風險與首要驗證)：風險 High，最大風險是規則擋下合法呼叫端或沒擋住瀏覽器；首要驗證是步驟 1 的契約探測，排在所有實作之前。

## 實作步驟

> SCN-001～SCN-009 於 2026-12-11 核准，TBD-1～TBD-8 已解決（見 [README.md](./README.md#gherkin-核准紀錄)）。步驟 2 之後都要等 issue-50 併入 `main`、本分支 rebase 之後才可執行。步驟 1 只做探測、不改產品程式，用來確認已定案的 TBD-1～TBD-3 的前提成立；結果推翻任何一項時，停下來交給使用者，不自行改驗收劇本。

1. ✅ **步驟 1：標頭契約探測（首要驗證）**（支援 SCN-003、SCN-005；定案 TBD-1～TBD-3 的前提）
   - 相依：無。
   - 產出：探測腳本放 `docs/issues/issue-51/probe/`；本步驟的證據段。
   - 內容：
     - 起一個只記錄請求標頭並回 200 的本機伺服器，記下每個請求的 method、path、`Origin`、`Host`、`Content-Type`、`Sec-Fetch-Site`、`Sec-Fetch-Mode`。
     - repo 內呼叫端：SDK `MemoriaClient`（Node 22.16.0 與 22.20.0）的一個 POST 與一個 GET；`memoria adapter claude-code` 的 `UserPromptSubmit`；curl 照文件範例的 POST。
     - 瀏覽器：另一個本機 port 提供攻擊頁，在 headless Chrome 中送 SCN-003 的三種請求，目標是記錄伺服器。
     - 暫存 `MEMORIA_HOME`、`env -u` 清掉 `LIBSQL_URL`、`MEMORIA_EMBED_PROVIDER`、`MEMORIA_VECTOR_TIMEOUT_MS`、`MEMORIA_HOME`；自己起的行程以 PID 個別關掉。
   - 完成判準：
     - 判準本身的對照：以 curl 手動加 `Origin: https://evil.example` 送一次，紀錄中看得到它；看不到就代表擷取方式錯了，其他結果不算數。
     - 結果表：呼叫端 × 標頭。
     - Chrome 三種請求都記到非本機 `Origin`（或記到沒有）；沒有 `Origin` 的請求要列出來，因為 TBD-1 的規則擋不住它。
     - 依結果回報已定案的 TBD-1～TBD-3 前提是否仍成立；不成立時交給使用者裁決。
     - 限制照實記下：只測 Chrome；Firefox、Safari 沒測。
   - **證據（2026-12-11）**：
     - 被測狀態：產品程式與 `main` 的 `deadc1c` 相同（探測當時的提交是 `dc85987`，rebase 到 `38dcf83` 之後是 `2cde384`；步驟 1 不改產品程式），探測腳本為本步驟提交的 `docs/issues/issue-51/probe/`。記錄伺服器不是 `memoria serve`，是 `probe/capture-server.mjs`：只記標頭、回 200、不送 CORS 標頭。
     - 命令（repo 根目錄，輸出目錄是 scratchpad 下新建的空目錄）：`env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST NODE_22_16={官方 tarball 解出的 v22.16.0 node} bash docs/issues/issue-51/probe/run-probe.sh {輸出目錄}`，exit 0。腳本自己設定暫存 `MEMORIA_HOME`；記錄伺服器綁 `127.0.0.1`，以 `$!` 取得 PID 並與伺服器自報的 PID 比對後才繼續，結束時以 PID 關掉。
     - 環境：Node v22.16.0（官方 tarball，SHASUMS256 雜湊相符）與 v22.20.0；curl 8.18.0；Google Chrome 159.0.8154.58 headless，每次用新建的 `--user-data-dir`，`--host-resolver-rules` 只放行 `localhost`、`127.0.0.1` 與對到 `127.0.0.1` 的 `evil.example`，其他名稱一律解析失敗，`--no-proxy-server`。
     - 判準對照：curl 手動加 `Origin: https://evil.example` 的請求在紀錄中看得到 `https://evil.example`（下表第一列），`summarize.mjs` 印出「OK 所有判準成立」。
     - 失敗對照：以 `PROBE_DROP_ORIGIN=1` 啟動一個會丟掉 Origin 的記錄伺服器，送同一個 curl，`summarize.mjs --control-only` 印出「FAIL 判準對照失敗：curl 手動加的 Origin: https://evil.example 沒有出現在紀錄中」，exit 1。擷取壞掉時判準會變紅。
     - 第一次執行（未列入結果）：Chrome 規則漏了 `EXCLUDE 127.0.0.1`，攻擊頁 `ERR_NAME_NOT_RESOLVED`，`summarize.mjs` 對三種請求各報「紀錄中沒有這個請求」並 exit 1；補上規則後重跑即上表。這也證明 Chrome 的請求沒到時判準會變紅。
     - 結果表（`summarize.mjs` 原樣輸出；API port 寫成 P，攻擊頁 port 寫成 Q；「（無）」是沒有這個標頭）：

       | 呼叫端 | 請求 | Origin | Host | Content-Type | Sec-Fetch-Site | Sec-Fetch-Mode |
       |---|---|---|---|---|---|---|
       | curl-origin-control | POST /v1/recall | https://evil.example | localhost:P | text/plain | （無） | （無） |
       | curl-doc-remember | POST /v1/remember | （無） | localhost:P | application/json | （無） | （無） |
       | curl-doc-health | GET /v1/health | （無） | localhost:P | （無） | （無） | （無） |
       | curl-nobody-wiki-build | POST /v1/wiki/build | （無） | localhost:P | （無） | （無） | （無） |
       | sdk-node-v22.16.0 | POST /v1/remember | （無） | localhost:P | application/json | （無） | cors |
       | sdk-node-v22.16.0 | POST /v1/recall | （無） | localhost:P | application/json | （無） | cors |
       | sdk-node-v22.16.0 | GET /v1/health | （無） | localhost:P | （無） | （無） | cors |
       | node-http-v22.16.0 | POST /v1/remember | （無） | localhost:P | application/json | （無） | （無） |
       | node-http-v22.16.0 | POST /v1/recall | （無） | localhost:P | application/json | （無） | （無） |
       | node-http-v22.16.0 | GET /v1/health | （無） | localhost:P | （無） | （無） | cors |
       | sdk-node-v22.20.0 | POST /v1/remember | （無） | localhost:P | application/json | （無） | cors |
       | sdk-node-v22.20.0 | POST /v1/recall | （無） | localhost:P | application/json | （無） | cors |
       | sdk-node-v22.20.0 | GET /v1/health | （無） | localhost:P | （無） | （無） | cors |
       | node-http-v22.20.0 | POST /v1/remember | （無） | localhost:P | application/json | （無） | （無） |
       | node-http-v22.20.0 | POST /v1/recall | （無） | localhost:P | application/json | （無） | （無） |
       | node-http-v22.20.0 | GET /v1/health | （無） | localhost:P | （無） | （無） | cors |
       | adapter-claude-code | POST /v1/recall | （無） | localhost:P | application/json | （無） | cors |
       | chrome-cross-origin | GET /attack.html | （無） | 127.0.0.1:Q | （無） | none | navigate |
       | chrome-cross-origin（fetch-nocors-textplain） | POST /v1/remember | http://127.0.0.1:Q | localhost:P | text/plain | cross-site | no-cors |
       | chrome-cross-origin（fetch-nocors-nobody） | POST /v1/wiki/build | http://127.0.0.1:Q | localhost:P | （無） | cross-site | no-cors |
       | chrome-cross-origin | GET /favicon.ico | （無） | 127.0.0.1:Q | （無） | same-origin | no-cors |
       | chrome-cross-origin（form-textplain） | POST /v1/remember | http://127.0.0.1:Q | localhost:P | text/plain | cross-site | navigate |
       | chrome-rebind | GET /__probe/rebind.html | （無） | evil.example:P | （無） | （無） | （無） |
       | chrome-rebind（rebind-get） | GET /v1/brief | （無） | evil.example:P | （無） | （無） | （無） |
       | chrome-rebind（rebind-post-json） | POST /v1/remember | http://evil.example:P | evil.example:P | application/json | （無） | （無） |
       | chrome-rebind | GET /favicon.ico | （無） | evil.example:P | （無） | （無） | （無） |

     - 列說明：`curl-doc-*` 照根目錄 `AGENTS.md`「Agent Runtime Quickstart」的寫法；`curl-nobody-wiki-build` 照 `scripts/test-http-api.sh` 的 `curl -sf -X POST .../v1/wiki/build`；`sdk-node-*` 是 `MemoriaClient` 的 `remember`、`recall`、`health`；`node-http-*` 照 TBD-4 記下的 `downstream-http-sidecar` 寫法重現（`node:http` 的 request 只設 `Content-Type` 與 `Content-Length`，GET `/v1/health` 用 `fetch`），不是下游程式本身；`adapter-claude-code` 是 `./cli adapter claude-code` 收到 `UserPromptSubmit` 時送出的請求（只有一個 recall）。`chrome-*` 的 GET `/attack.html`、`/__probe/rebind.html`、`/favicon.ico` 是載入探測頁本身，不是受測請求。
     - Chrome 三種跨來源寫入都帶 `Origin: http://127.0.0.1:Q`（攻擊頁的來源，不是伺服器自己的來源）。依 SCN-003 攻擊頁由另一個本機 port 提供，所以 Origin 是本機位址；TBD-1 (a) 拒絕任何 `Origin`，不看它是不是本機。沒有任何一個跨來源寫入少了 `Origin`。表單送出的 body 是 `{"timestamp":...,"events":[],"pad":"="}` 加 CRLF，`JSON.parse` 成功，證實表單組得出合法 JSON。
     - DNS rebinding 模擬（`evil.example` 對到 `127.0.0.1`，頁面與 API 同源）：同源 GET `/v1/brief` 沒有 `Origin`，頁面讀得到回應（DOM 記錄 `status 200 readable=true`），只有 Host 是 `evil.example:P`；同源 POST 帶 `Origin: http://evil.example:P`。
     - 結論，已定案的前提都成立，沒有推翻任何一項：
       - TBD-1 (a)：repo 內呼叫端（curl、SDK 在 22.16.0 與 22.20.0、adapter）與下游寫法的重現都不送 `Origin`，Node 內建 `fetch` 不會自己加；Chrome 的三種跨來源寫入都帶 `Origin`。
       - TBD-2 (a)：DNS rebinding 的同源 GET 不帶 `Origin`，只能靠 Host 擋，Host 確實是攻擊者網域；repo 內呼叫端的 Host 都是 `localhost:P`。
       - TBD-3 (b)：有 body 的呼叫端都送 `application/json`；沒有 body 的 curl POST 不帶 Content-Type。Chrome 的兩個有 body 的跨來源寫入都是 `text/plain`。
     - 實作要注意的發現：Node 內建 `fetch`（undici）會送 `Sec-Fetch-Mode: cors`；Chrome 對 `http://evil.example` 這種非安全來源完全不送 `Sec-Fetch-*`。兩者都說明一般模式不能沿用 `--ui` router 的 `Sec-Fetch-Site` 判斷，核准的規則也沒有用到它。
     - 限制：只測 Chrome 159 headless，Firefox、Safari 沒測。攻擊頁在本機 port，沒有測公開網站對 loopback 的請求（Chrome 的 Local Network Access 可能另外阻擋或要求權限，本 issue 不依賴它）。`downstream-http-sidecar` 只重現寫法，沒有擷取下游本身的請求；它的 Host（服務名稱加 `:3917`）依 TBD-4 由連線網址決定，沒有探測。adapter 只測 claude-code 的 `UserPromptSubmit`，codex、antigravity 走同一個 SDK。
     - 殘留行程：每次 Chrome 結束後以新建的 profile 路徑檢查 `ps`，兩次都是「（無）」；探測結束後以 `capture-server.mjs`、`sdk-call.mts`、`node-http-call.mjs`、輸出目錄名稱檢查 `ps`，沒有殘留。
2. ✅ **步驟 2：請求檢查的純函式**（SCN-001、SCN-002、SCN-004、SCN-006、SCN-007 的判斷部分）
   - 相依：步驟 1；issue-50 已併入 `main` 且本分支已 rebase（TBD-1～TBD-3、TBD-5 與相關 Scenario 已於 2026-12-11 核准）。
   - 產出：`checkRequest` 純函式；`tests/` 下的 `node:test` 單元測試。
   - 完成判準：
     - 改 `createServer` 前先跑 `gitnexus_impact`，回報影響範圍。
     - 紅燈：單元測試因目標行為失敗，不是 import 錯誤。
     - 測試覆蓋：`Origin` 有、無、`null`；SCN-004 的五個 Host；SCN-006 的四種 Content-Type；沒有 body 的 POST。期望值是寫死的字面值。
     - `pnpm run check`、`pnpm run test:unit` 通過。
   - **證據（2026-12-11）**：
     - rebase：本分支先 rebase 到 `0c81919`（issue-50 併入後），完成實作後再 rebase 到 `38dcf83`。三個文件提交的內容與 rebase 前逐一 `git diff` 為空，驗收劇本區塊與原核准版本相同，所以核准 commit 映射為 `2cde384`（原 `dc85987`），`e4b9543`、`66bc41a` 分別對應原 `1b04e74`、`8235db9`。
     - GitNexus impact（repo `Memoria`，索引停在 `deadc1c`，不含 issue-50 新增的 symbol）：`createServer` upstream 風險 LOW，直接呼叫者 `startServer`（另有一筆 confidence 0.5 的 `scripts/ui-browser-fixture.mts`，實際是它自己的 `http.createServer`，不是本函式）；`startServer` upstream 風險 LOW，呼叫者是 `registerServeCommand`、`registerSetupCommand`、`scripts/ui-http-driver.mts`。`createServer` 的簽章沒有改，這三個呼叫者都不用改。
     - 產出：`src/server.ts` 的 `checkRequest`、`requestHasBody`（判斷有沒有 body 只看 `Content-Length` 與 `Transfer-Encoding`，不讀 body）；`tests/request-guard.test.ts` 19 項。期望值是 SCN 的字面值與步驟 1 擷取到的實際標頭值。
     - 紅燈：先讓 `checkRequest` 一律回 `null`、`requestHasBody` 一律回 `false`（等於改動前沒有任何檢查），`node --import tsx --test tests/request-guard.test.ts` exit 1，19 項中 11 項失敗，都是 `AssertionError`（預期 403 或 415 卻得到放行、`Content-Length: 95` 判成沒有 body）；通過的 8 項都是「應該放行」的案例。不是 import 錯誤。
     - 綠燈：實作後同一個命令 exit 0，19 項全過；`pnpm run check` 通過。全套 `pnpm run test:unit` 見步驟 4。
     - 重構：code-simplify 檢視後沒有要改的地方（三條規則各一個 if、兩個小輔助函式，沒有重複），記 no-op，最終狀態的綠燈見步驟 4 與 rebase 後的重跑。
     - 與計畫的差異：計畫的輸入「綁定位址是否為 loopback」由呼叫端算好傳入（欄位 `checkHost`），`port` 也一併傳入，因為 Host 要比對伺服器自己的 port。Host 沒帶 port 時視為 80（HTTP 的預設 port）；名稱比對不分大小寫。這兩點是「本機名稱加 port」的實作細節，沒有改變核准的規則。
     - NOTE（2026-12-11）：步驟 6 依 TBD-9、TBD-10 改了 Host 規則，`port` 欄位換成 `boundHost`，沒帶 port 的 Host 改為放行；上面的紅綠燈證據描述的是當時的規則。
3. ✅ **步驟 3：接進 `createServer` 與端到端測試**（SCN-001～SCN-004、SCN-006～SCN-008）
   - 相依：步驟 2。
   - 產出：`src/server.ts`（視 TBD-2 另改 `src/cli/commands/serve.ts`）；`scripts/test-http-api.sh` 新增「cross-origin guard」段落。
   - 完成判準：
     - 外迴圈紅燈：新段落先在改動前的程式上跑，SCN-001 因回 200 而失敗。
     - SCN-002 每一列先記下狀態，送出被拒的請求後再比對，確認沒有寫入；`/v1/sources` 那一列用暫存檔，不碰真實檔案。
     - SCN-004 以 curl 的 `-H 'Host: ...'` 模擬 DNS rebinding。
     - SCN-008 以 issue-50 的 `--host 0.0.0.0` 啟動。
     - SCN-003 不放進 CI：在本機以 headless Chrome 跑步驟 1 的攻擊頁，對實作後的伺服器重跑，記錄三個請求都回 403、狀態沒變。CI 沒有瀏覽器 job，這一項是手動證據，在 README 揭露。
     - mutation：拿掉 Origin 檢查，SCN-001 與 SCN-002 必須失敗。
   - **證據（2026-12-11）**：
     - 實作：`createServer` 在路由比對前呼叫 `checkRequest`，被拒時 `req.resume()` 丟掉 body 後以既有 `sendError()` 回 `{ok:false,error}`。綁定位址與 port 在每個請求時從 `server.address()` 讀，`isLoopbackHost`（issue-50）判斷是否 loopback。
     - 與計畫的差異：計畫寫「`startServer` 已解析位址，傳一個布林或位址給 `createServer`」，並視 TBD-2 改 `src/cli/commands/serve.ts`。實際改成在 `createServer` 內讀實際監聽中的 socket，`createServer` 與 `startServer` 的簽章、`serve.ts`、`setup.ts`、`scripts/ui-http-driver.mts` 都不用改，而且 Host 檢查跟著真正監聽的位址走（例如 `serve --host ::1` 讀到 `::1`、`0.0.0.0` 讀到 `0.0.0.0`）。
     - 外迴圈紅燈：新段落在改動前的產品程式上跑（當時 `checkRequest` 是上面的空殼，沒有接進 `createServer`），`bash scripts/test-http-api.sh` exit 1，停在「✗ SCN-001: 應回 403，實際 200」。第一次跑時停在 issue-50 段落的「監聽行程不是剛啟動的 PID」，原因是 worktree 沒有 `dist/`，`./cli` 改經 pnpm 與 tsx 啟動，`$!` 不是 node 本身；先 `pnpm run build` 再跑（CI 也是先 build），與本 issue 無關。
     - 綠燈：實作並 `pnpm run build` 後，`bash scripts/test-http-api.sh` exit 0，issue-51 段落輸出：
       - SCN-001：403、`{ok:false,error}` 說明 cross-origin，telemetry 筆數不變；不帶 Origin 的同一個 recall 會加一筆。
       - SCN-002：remember、sources、recall outcome、wiki build（`Origin: null`、沒有 body）、wiki file-query、repos（`Origin: http://localhost:8080`）、summary dismiss 七列都回 403 且狀態不變；每列接著送不帶 Origin 的同一個請求，狀態都有變（判準看得出寫入）。
       - SCN-004：Host `evil.example:P`、`127.0.0.1.nip.io:P` 回 403，`localhost:P`、`127.0.0.1:P`、`[::1]:P` 回 200；另加 `memoria:P` 回 403，作為 SCN-008 的對照。
       - SCN-006：`application/json` 與 `application/json; charset=utf-8` 回 200；`text/plain` 與沒有 Content-Type 回 415，stats 不變。
       - SCN-007：沒有 Origin、Content-Type 與 body 的 POST `/v1/wiki/build` 回 200。
       - SCN-008：`--host 0.0.0.0` 時 Host `memoria:P` 的 GET `/v1/health` 回 200，帶 Origin 的 POST `/v1/remember` 回 403。
     - 第一次綠燈跑時 SCN-002 的 dismiss 列報「sync 之後沒有 pending 摘要」：tag 建在登記之前，登記時的歷史掃描已經看過它。改成登記之後再建 commit 與 tag，sync 才產生 pending 的 release 摘要。這是測試資料的修正，斷言沒有改。
     - mutation（每次只關掉一條規則、重新 build，跑單元測試與 `test-http-api.sh`，跑完還原，`cmp` 確認 `src/server.ts` 與原檔相同）：
       - 拿掉 Origin 檢查：單元測試 5 項失敗；E2E 停在「✗ SCN-001: 應回 403，實際 415」（Origin 不擋了，改由 Content-Type 擋）。再用去掉 SCN-001 區塊的暫存副本跑，停在「✗ SCN-002 remember: 應回 403，實際 200」。SCN-001 與 SCN-002 都會失敗。
       - 拿掉 Host 檢查：單元測試 4 項失敗；E2E 停在「✗ SCN-004 Host evil.example:P: 應回 403，實際 200」。
       - 拿掉 Content-Type 檢查：單元測試 1 項失敗；E2E 停在「✗ SCN-006 text/plain: 應回 415，實際 200」。
       - Host 檢查一律開啟（不看綁定位址）：單元測試不受影響（`requestFacts` 沒有單元測試；步驟 6 依 TBD-12 抽出 `bindFacts` 補上）；E2E 先停在 issue-50 的「✗ SCN-004: http://LAN_IP:P/v1/health 應回 200，實際 403」，用去掉 issue-50 SCN 區塊的暫存副本跑則停在「✗ SCN-008 Host memoria:P: 應回 200，實際 403」。
     - SCN-003 與 DNS rebinding（手動，CI 沒有 Chrome）：`docs/issues/issue-51/probe/run-browser-check.sh` 起一個真的 `memoria serve`（預設 127.0.0.1、暫存 `MEMORIA_HOME`），`browser-check.mjs` 以 headless Chrome 159 開步驟 1 的攻擊頁，再開 `http://evil.example:P/v1/brief`（`--host-resolver-rules` 對到 127.0.0.1）並在那份文件裡以同源 `fetch` 讀寫。伺服器回的狀態碼從 Chrome 的 net log 讀（no-cors 與 iframe 表單的結果 JavaScript 看不到）。前後比對 `/v1/stats` 的 sessions、events 與 knowledge 目錄的檔案和修改時間。
       - 改動前（`src/server.ts` 暫時換回 `main` 的版本並 build）：exit 1。三種跨來源寫入、rebinding 的導覽、GET 與 POST 全部 `HTTP/1.1 200 OK`；rebinding 頁讀到 `/v1/brief` 的內容；stats 從 `0/0` 變 `3/0`，wiki 頁面被重建、多了 `Daily/2026-12-11.md`。
       - 改動後：exit 0。六個請求全部 `HTTP/1.1 403 Forbidden`（跨來源三個帶 `Origin: http://127.0.0.1:Q`；rebinding 的導覽與 GET 沒有 Origin，被 Host 檢查擋下；rebinding 的 POST 帶 `Origin: http://evil.example:P`）；rebinding 頁的 GET 讀到的是 403 的錯誤訊息；stats 維持 `0/0`，knowledge 目錄的檔案與修改時間完全相同。
       - 兩次 Chrome 都自己結束，以 profile 路徑檢查 `ps` 沒有殘留；`memoria serve` 以 PID 關掉。
4. ✅ **步驟 4：既有回歸**（SCN-005）
   - 相依：步驟 3。
   - 產出：本步驟的證據段。
   - 完成判準：
     - 依根目錄 `AGENTS.md`「CI Parity Checklist」跑 static 與五個 E2E 組，以及 npm-install job 的 Linux 腳本；依 project.md 地雷 M-4 清掉環境變數後執行。
     - 沒有修改任何既有腳本送出的請求標頭；有腳本被擋就停下回報，不改測試遷就規則。
     - SDK 與三個 adapter 由 `test-claude-code-adapter`、`test-codex-adapter`、`test-antigravity-adapter`、`test-http-api` 覆蓋。
     - 推上分支跑 CI 不在本輪範圍，留到推送時補。
   - **證據（2026-12-11）**：
     - 全套回歸（實作完成、`main` 於 `0c81919` 時的工作區；環境變數依 M-4 以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST` 清掉），每一項 exit 0：
       - static：`pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run test:unit`、`bash -n install.sh`。`pnpm run release:docs-check` 在改完文件後另跑，見步驟 5。
       - core：`test-pure-functions`、`test-smoke`、`test-cli-memory`、`test-memory-attributes`、`test-brief-scope`、`test-migrations`、`test-prune`、`test-utility-ranking`、`test-bootstrap`、`test-setup-onboarding`。
       - adapters：`test-adapter-runtime`、`test-claude-code-adapter`、`test-codex-adapter`、`test-antigravity-adapter`、`test-utility-shadow`。
       - wiki：`test-wiki-ingest`、`test-wiki-build`、`test-wiki-query-fileback`、`test-wiki-lint`。
       - http-mcp：`test-memory-browser`、`test-ui-http`、`test-http-api`、`test-mcp-e2e`、`test-vector-recall`。
       - repo：`test-repo-git-exec`、`test-repo-registry`、`test-repo-sync`、`test-repo-events`、`test-repo-summary`、`test-repo-promotion`、`test-repo-edge`、`test-repo-noninvasive`。
       - npm-install（Linux）：`test-installer-platform`、`test-service-manager`、`test-npm-install`。
       - release：`pnpm run release:package`、`test-no-clone-install`。
     - rebase 到 `38dcf83`（只改 `docs/issues/issue-50/README.md`）之後重跑：`pnpm run build`、`pnpm run check` exit 0；`pnpm run test:unit` exit 0，65 項全過（既有 46 項加本 issue 19 項）；`bash scripts/test-http-api.sh` exit 0，issue-51 段落輸出與上面相同；`pnpm run release:docs-check` exit 0。
     - 沒有修改任何既有腳本送出的請求標頭：`scripts/test-http-api.sh` 只在檔頭註解加一行、在 issue-50 段落之後新增 issue-51 段落，其他腳本沒有改。
     - 既有呼叫端對實作後真的 `memoria serve` 實跑（`probe/check-callers.sh`，exit 0）：curl 照根目錄 `AGENTS.md` 的範例送 POST `/v1/remember`、POST `/v1/recall`、GET `/v1/health` 與沒有 body 的 POST `/v1/wiki/build` 都 ok；SDK `MemoriaClient` 在 Node 22.16.0 與 22.20.0 的 remember、recall、health 都 ok；`downstream-http-sidecar` 寫法的重現在兩個版本都是三個 200；`memoria adapter claude-code` 與 `codex` 的 `UserPromptSubmit` 都帶出 curl 寫入的記憶。`antigravity` 的 hook 事件不同，由 `test-antigravity-adapter` 覆蓋。`sdk-call.mts` 與 `node-http-call.mjs` 本步驟改成檢查回應（ok 或 200），步驟 1 對擷取伺服器跑時同樣成立。
5. ✅ **步驟 5：常青文件、CHANGELOG 與回連**（SCN-009）
   - 相依：步驟 3；TBD-7 定案影響 CHANGELOG 寫法。
   - 產出：README `## 涉及檔案` 的「文件」小節列出的檔案；本 issue README 概述裡指向 issue-50 的文字改成相對連結。
   - 完成判準：
     - `grep -n "403\|415"` 在 `docs/API.md` 與 `.zh-TW.md` 的一般模式段落有結果；人工閱讀改寫的段落。
     - 中英文內容一致。
     - `pnpm run release:docs-check` 通過。
   - **證據（2026-12-11，靜態檢查，不改變可觀察行為）**：
     - 更新的文件：`docs/API.md` 與 `docs/API.zh-TW.md` 新增「Requests the server refuses／伺服器會拒絕的請求」一節（三條規則、狀態碼、`error` 開頭、檢查順序、非 loopback 綁定不檢查 Host、非瀏覽器呼叫端不需修改的條件）；根目錄 `AGENTS.md`「HTTP API (Phase 1)」段補一段；`docs/OPERATIONS.md`「HTTP server exposure」新增「Browser cross-origin requests and DNS rebinding」，寫明防護、非 loopback 綁定時的殘餘風險（issue-50 TBD-12 指定由本 issue 補上）、反向代理的 Host 與 Origin、只測過 Chrome；`CHANGELOG.md` `[Unreleased]` 的 Changed 加一筆 Breaking、Compatibility and upgrade 加一筆，issue-50 的文字沒有動。各檔的最後驗證行補上本次日期與範圍。
     - `grep -n "403\|415" docs/API.md docs/API.zh-TW.md`：兩檔新節的三列表格各有 `403`、`403`、`415`（第 63～65 行）。
     - 中英文對照閱讀新節，內容一致。
     - `pnpm run release:docs-check` exit 0（「Release doc sync check passed for v2.0.0」）。
     - README 概述與「與 issue-50 的關係」改成連到 `../issue-50/README.md`。

6. ✅ **步驟 6：依 review-3a34aa6 的決定修正 Host 規則**（SCN-004、SCN-009 重新核准；TBD-9～TBD-12）
   - 相依：步驟 1～5；SCN-004、SCN-009 於 2026-12-11 重新核准（`be1e9ed`）。
   - 產出：`src/server.ts` 的 Host 比對與 `bindFacts`；`tests/request-guard.test.ts`；`scripts/test-http-api.sh` 的 SCN-004；`probe/run-port-forward-check.sh`；步驟 5 列的文件同步新規則，`AGENTS.md` 補空行（TBD-11）。
   - 完成判準：
     - 紅燈是斷言失敗，不是 import 錯誤；外迴圈在改動前的程式上失敗。
     - 本機名稱換了埠號放行（單元與 E2E）；綁 `127.0.0.2` 時它印出的網址回 200、`evil.example` 回 403；攻擊者的名稱不論埠號都回 403；埠號語法不對（`localhost:9000@evil.example`、`localhost:1:2`）仍回 403。
     - `probe/run-browser-check.sh` 仍全部擋下；真的 TCP 轉發器經轉發埠以 `http://localhost:{轉發埠}` 讀寫回 200。
     - 只為規則改變修改既有的 issue-51 斷言，逐項列出；不動 issue-50 與更早的測試。
   - **證據（2026-12-11）**：
     - 實作：
       - Host 只比對名稱：Host 須符合「名稱」或「名稱:數字」，名稱是方括號內的 IPv6 字面值或不含冒號的字串；埠號不比對。名稱不分大小寫，等於 `localhost`、`127.0.0.1`、`[::1]` 或綁定位址時放行。
       - `bindFacts(server.address())`（TBD-12 抽出的純函式）：位址未知（還沒監聽或是 pipe）時檢查 Host、沒有綁定位址；非 loopback 時不檢查；loopback 時檢查，綁定位址是 Node 回報的 `address`，IPv6 加方括號。`requestFacts` 改用它，`RequestFacts` 的 `port` 欄位換成 `boundHost`。
       - 錯誤訊息改成 `Forbidden: Host header "…" does not name this server; while bound to loopback only the host names localhost, 127.0.0.1, [::1]（綁在其他位址時再加上它） are accepted (any port)`，開頭 `Forbidden: Host header` 與文件相同。
     - IPv6 綁定位址的比對規則（本步驟當時）：以文字比對 Node 回報的形式，不做正規化。Node 會把綁定位址轉成固定的寫法（實測 `--host 0:0:0:0:0:0:0:1` 回報 `::1`、`::FFFF:7f00:1` 回報 `::ffff:127.0.0.1`、`127.000.0.1` 回報 `127.0.0.1`），`serve` 印出的網址（`serveUrl`）用的就是這個形式；單元測試以 `serveUrl` 的輸出字串逐一驗 `127.0.0.1`、`127.0.0.2`、`127.255.255.254`、`::1`、`::ffff:127.0.0.1`。大小寫不分（`[::FFFF:127.0.0.1]` 放行）。同一個位址的其他寫法被拒：`[::ffff:7f00:1]`、`[0:0:0:0:0:0:0:1]`、`127.1`。
     - NOTE（2026-12-12，review-365e8d3 的 MUST FIX）：原本這裡寫「瀏覽器會把 `http://[::ffff:127.0.0.1]:P` 改寫成 `[::ffff:7f00:1]`，所以用瀏覽器開會 403；curl、SDK 照印出的網址送不受影響」，後半句不實。SDK 與 adapter 用 Node `fetch`，送出的 Host 同樣是 URL 改寫後的 `[::ffff:7f00:1]`，所以綁在 `::ffff:127.0.0.1` 時 SDK 回 403、adapter 的 additionalContext 是空的；只有 `curl -g` 照原字面送才會過。上面的單元測試與 E2E 都用原字面的 Host，所以沒有抓到。修正與證據見步驟 7。
     - 單元紅燈：先放一個保留舊規則的 `bindFacts` 空殼（不給綁定位址、Host 照舊比對 port），`node --import tsx --test tests/request-guard.test.ts` exit 1，27 項中 5 項失敗，都是 `AssertionError`：換了埠號的本機名稱、沒帶埠號的本機名稱、綁定位址本身、`bindFacts` 的綁定位址、印出的網址。
     - 單元綠燈：實作後同一個命令 exit 0，27 項全過。
     - 外迴圈紅燈：`src/server.ts` 暫時換回步驟 3 的版本並 build，`bash scripts/test-http-api.sh` exit 1，停在「✗ SCN-004 Host localhost:9000: 應回 200，實際 403」，錯誤訊息是舊的「…with port P is accepted」。
     - 外迴圈綠燈：還原並 build，`bash scripts/test-http-api.sh` exit 0，issue-51 SCN-004 輸出：
       - 綁 127.0.0.1：`evil.example:P`、`evil.example:9000`、`127.0.0.1.nip.io:P`、`127.0.0.2:P`、`memoria:P`、`127.0.0.1.evil.example:9000`、`localhost.evil.example:9000`、`localhost:9000@evil.example`、`localhost:1:2` 回 403；`localhost:P`、`127.0.0.1:P`、`[::1]:P`、`localhost:9000` 回 200。
       - 綁 `127.0.0.2`：從啟動訊息讀出的 `http://127.0.0.2:P/v1/brief` 回 200，Host `localhost:9000` 回 200，Host `evil.example:P` 回 403。
       - 綁 `::ffff:127.0.0.1`：印出的 `http://[::ffff:127.0.0.1]:P/v1/brief` 回 200，另兩個同上。
     - mutation（改完重新 build，跑單元測試與 `test-http-api.sh`，跑完還原，`cmp` 確認與原檔相同）：
       - 不給綁定位址（`bindFacts` 在 loopback 時只回 `checkHost: true`）：單元 2 項失敗；E2E 停在「✗ SCN-004 127.0.0.2 印出的網址 http://127.0.0.2:P: 應回 200，實際 403」。
       - 埠號不檢查語法（`(?::\d+)?` 改成 `(?::.*)?`）：單元 1 項失敗；E2E 停在「✗ SCN-004 Host localhost:9000@evil.example: 應回 403，實際 200」。
     - 埠轉發（手動，`probe/run-port-forward-check.sh`）：起真的 `memoria serve --port 0`（預設 127.0.0.1），另起一個 `node:net` 的 TCP 轉發器（只搬位元組，不動請求，等同 `ssh -L`），從轉發埠送請求。
       - 改動後 exit 0：`http://localhost:{轉發埠}` 的 GET `/v1/health`、GET `/v1/brief`、POST `/v1/remember`，與 `http://127.0.0.1:{轉發埠}/v1/stats` 都回 200；直連的 stats 是 `1/1`（經轉發寫入的那一筆）；同一個轉發埠帶 `Host: evil.example:{轉發埠}` 回 403。
       - 改動前（`src/server.ts` 暫時換回步驟 3 的版本並 build）exit 1：四個請求都回 403，與 review-3a34aa6 的重現相同。
     - 瀏覽器（手動）：`probe/run-browser-check.sh` 對新的 build exit 0，六個請求都是 `HTTP/1.1 403 Forbidden`，rebinding 的 GET 讀到新的 Host 錯誤訊息，stats 維持 `0/0`，knowledge 目錄沒變，Chrome 自己結束、沒有殘留。
     - 既有呼叫端：`probe/check-callers.sh`（Node 22.16.0 與 22.20.0）exit 0，結果與步驟 4 相同。
     - 因規則改變而修改的既有 issue-51 斷言（其他既有斷言只把測試資料的 `port: PORT` 換成 `boundHost: '127.0.0.1'`，期望值沒變）：
       - `tests/request-guard.test.ts`「refuses a local name with another port」（`localhost:8080` → 403）改為「accepts a local name with another port」（→ 放行）。
       - 同檔「treats a Host without port as port 80」（`localhost` → 403，只有 port 80 放行）改為「accepts a local name without port」（→ 放行）。
       - 同檔「refuses names that only look local」的期望值沒變（綁 127.0.0.1 時 `127.0.0.2:P`、`[::ffff:127.0.0.1]:P` 仍 403），標題補上「other loopback addresses than the bound one」。
       - `scripts/test-http-api.sh` SCN-004 段落：原有六列的期望值沒變，標題與檔頭註解改成新規則，另加列與兩個綁定位址的區塊。
       - issue-50 與更早的測試沒有改。
     - 靜態檢查：`pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run test:unit`（73 項全過，原 65 項加本步驟 8 項）、`pnpm run release:docs-check`、`bash -n` 兩支改過或新增的腳本，都 exit 0。
     - 文件：`docs/API.md` 與 `.zh-TW.md` 的 Host 列與非瀏覽器呼叫端的條件、`AGENTS.md`（含 TBD-11 的空行）、`docs/OPERATIONS.md` 的 Host 說明與反向代理那一點（補上埠轉發可用、接受綁定位址）、`CHANGELOG.md` `[Unreleased]` 的兩筆 issue-51 條目，都改成新規則。TBD-13 決定不修，文件不加說明。

7. ✅ **步驟 7：綁定位址也接受 URL 改寫後的寫法**（review-365e8d3 的 MUST FIX；TBD-14；SCN-004 的 `::ffff:127.0.0.1` 情況）
   - 相依：步驟 6。不改核准的規則與 Gherkin：TBD-10 定案「伺服器印出的網址一定能用」，這一步讓它對 SDK 與 adapter 也成立。
   - 完成判準：
     - 測試用呼叫端實際送出的 Host：單元測試驗 `new URL(serveUrl(...)).host`；E2E 與探測腳本以 Node `fetch`、SDK `MemoriaClient` 與 adapter 連 `serve` 綁在 `::ffff:127.0.0.1` 時印出的網址。adapter 是 fail-open，判準是 additionalContext 帶出先寫入的記憶。
     - 先紅後綠，紅燈就是步驟 6 的行為。
     - reviewer 驗過會被擋的寫法修完仍被擋；只放寬綁定位址本身的第二種寫法。
   - **證據（2026-12-12）**：
     - 比對規則：綁定位址接受兩種寫法，Node 回報的（`serve` 印出的）與 `new URL('http://' + 綁定位址).hostname`（URL 標準改寫後的，`fetch`、SDK、adapter 與瀏覽器送的）。兩種都是同一個 IP 字面值，攻擊者的網頁沒辦法讓瀏覽器送出它。只有綁定位址多這一種寫法，Host 的名稱本身不做任何正規化，所以 `127.1`、`0x7f000001` 這類寫法照舊被擋。`127.0.0.x` 與 `::1` 兩種寫法相同，實際只多出 IPv4 對應位址的 `[::ffff:7f00:1]` 這一種。錯誤訊息列出的可用名稱也改由同一個函式產生（綁在 `::ffff:127.0.0.1` 時列出 `[::ffff:127.0.0.1], [::ffff:7f00:1]`）。
     - 取捨：沒有採用「把 Host 的名稱解析成 IP 再與綁定位址比對」。那會接受同一個位址的所有寫法（`127.1`、`0x7f000001`、`2130706433`、展開的 IPv6），規則變寬、要測的寫法變多，而這些寫法沒有已知呼叫端會送；最小修法只補上呼叫端實際會送的那一種。
     - 單元紅燈（`src/server.ts` 是 `365e8d3` 的版本）：`node --import tsx --test tests/request-guard.test.ts` exit 1，27 項中 2 項失敗，都是 `AssertionError`：綁定位址本身（`[::ffff:7f00:1]` 被拒），與「每個用戶端照印出的網址送的 Host」（`[::ffff:7f00:1]:3917 for http://[::ffff:127.0.0.1]:3917`，錯誤 `Forbidden: Host header "[::ffff:7f00:1]:3917" does not name this server…`）。同時加上的被擋寫法清單在紅燈時已通過，是回歸防護。
     - 單元綠燈：實作後 27 項全過；`pnpm run test:unit` 73 項全過。
     - E2E 紅燈（`365e8d3` 的 build）：`bash scripts/test-http-api.sh` exit 1。`127.0.0.2` 區塊通過（`fetch` 的 Host 是 `127.0.0.2:P`、adapter 帶出記憶，證明判準可以變綠）；`::ffff:127.0.0.1` 區塊停在「✗ SCN-004 ::ffff:127.0.0.1 fetch http://[::ffff:127.0.0.1]:P/v1/brief: 應回 200，實際「[::ffff:7f00:1]:P 403 …」」。
     - E2E 綠燈：exit 0。綁 `::ffff:127.0.0.1` 時 curl 回 200；`fetch` 送 Host `[::ffff:7f00:1]:P` 回 200；`adapter claude-code --server` 印出的網址帶出記憶；`localhost:9000` 回 200；`evil.example:P` 回 403。
     - SDK 與 adapter 紅燈（`365e8d3` 的 build，綁 `::ffff:127.0.0.1`，以 curl -g 先寫入範例 session）：SDK `MemoriaClient` 在 Node 22.16.0 與 22.20.0 的 remember、recall、health 都是 `not ok: Forbidden: Host header "[::ffff:7f00:1]:P" …`，exit 1；`adapter claude-code` 與 `codex` 都 exit 0，輸出 `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit","additionalContext":""}}`，判準（additionalContext 要含 `TS-first`）丟出錯誤。
     - SDK 與 adapter 綠燈：`probe/check-callers.sh` 新增的第二段 exit 0：伺服器印出 `http://[::ffff:127.0.0.1]:P`；`curl -g` 寫入 ok；`fetch` GET `/v1/health`（Host `[::ffff:7f00:1]:P`）回 200；SDK 在 22.16.0 與 22.20.0 都 `all ok`；`claude-code` 與 `codex` 的 additionalContext 都帶出記憶（220 字）。`check-callers.sh` 原本的 adapter 判準是對整個 JSON 找 `TS`，改成只看 additionalContext 是否含 `TS-first`，空字串一定失敗。
     - 被擋寫法的回歸（`probe/check-host-spellings.sh`，以原始 socket 送 Host，curl 與 `fetch` 會改寫 Host，這裡不會）：exit 0，四個伺服器 44 列全部符合。
       - 綁 127.0.0.1：`localhost:P`、`127.0.0.1:P`、`[::1]:P`、`localhost:9000` 回 200；`127.1`、`0x7f000001`、`2130706433`、`127.0.0.1.`、`127.0.0.2`、`[::ffff:127.0.0.1]`、`[::ffff:7f00:1]`、`evil.example`、`localhost.evil.example` 回 403。
       - 綁 127.0.0.2：`127.0.0.2:P`、`127.0.0.2`、`localhost:P` 回 200；`127.000.000.002`、`127.2`、`0x7f000002`、`2130706434`、`127.0.0.2.`、`127.0.0.3`、`[::ffff:127.0.0.2]`、`[::ffff:7f00:2]`、`evil.example` 回 403。
       - 綁 ::ffff:127.0.0.1：`[::ffff:127.0.0.1]:P`、`[::ffff:7f00:1]:P`、`[::FFFF:7F00:1]:P`、`localhost:9000` 回 200；`[::ffff:127.0.0.2]`、`[::ffff:7f00:2]`、`[0:0:0:0:0:ffff:7f00:1]`、`[::ffff:127.1]`、`127.0.0.2`、`127.1`、`evil.example` 回 403。
       - 綁 ::1：`[::1]:P`、`[::1]` 回 200；`[0:0:0:0:0:0:0:1]`、`[::0001]`、`[0::1]`、`[::1%lo]`、沒有方括號的 `::1:P`、`evil.example` 回 403。
     - 瀏覽器限制：步驟 6 揭露的「綁在 IPv4 對應位址時，用瀏覽器開印出的網址會回 403」已不成立。瀏覽器送的就是 URL 改寫後的 `[::ffff:7f00:1]:P`，上面的原始 socket 實測回 200；沒有另外用 headless Chrome 開（review-365e8d3 記錄 Chrome 對這個網址的 `--dump-dom` 沒有輸出）。
     - 其他重跑（新的 build）：`probe/run-port-forward-check.sh` exit 0；`probe/run-browser-check.sh` exit 0，六個請求都 403、stats 與 knowledge 不變、沒有殘留 Chrome；`pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run release:docs-check`、`bash -n` 改過或新增的腳本都 exit 0。
     - 修改的既有斷言：`tests/request-guard.test.ts`「compares the bound address as text: other spellings of the same address are refused」中，綁 `[::ffff:127.0.0.1]` 時 `[::ffff:7f00:1]` 由 403 改為放行，測試改名並擴充被擋寫法；「accepts the URL serve prints」改為同時驗原字面與 `new URL(...).host`。`scripts/test-http-api.sh` 綁定位址區塊只新增 `fetch` 與 adapter 的檢查，既有斷言沒變。issue-50 與更早的測試沒有改。
     - 文件更正：`docs/API.md` 與 `.zh-TW.md` 的 Host 列改成綁定位址接受兩種寫法、其他寫法被拒；`:69`「SDK、adapter 照 `serve` 印出的網址連線不必改」修正後成立（上面 SDK 與 adapter 的綠燈），沒有改。OPERATIONS、AGENTS.md、CHANGELOG 只寫「綁定位址」，修正後仍成立，沒有改。

## 測試策略

| 驗收編號 | 測試層級與策略 |
| --- | --- |
| SCN-001 | `scripts/test-http-api.sh` cross-origin guard 段落：重現協調者的實測請求，斷言 403 與 telemetry 筆數不變 |
| SCN-002 | 同一段落逐列送出、前後比對狀態；判斷規則另由單元測試覆蓋 |
| SCN-003 | 手動證據：headless Chrome 跑攻擊頁（步驟 1 的探測、步驟 3 以 `probe/run-browser-check.sh` 對改動前後的真伺服器各跑一次）；CI 沒有瀏覽器 job |
| SCN-004 | 單元測試覆蓋各種 Host、埠號語法、綁定位址與 `bindFacts`；`test-http-api.sh` 以 `-H 'Host: ...'` 端到端驗 403 與 200，另以 `--host 127.0.0.2`、`::ffff:127.0.0.1` 啟動，以 curl、Node `fetch` 與 adapter 連印出的網址；SDK 在兩個 Node 版本由 `probe/check-callers.sh` 手動驗；埠轉發以 `probe/run-port-forward-check.sh`、各種 Host 寫法以 `probe/check-host-spellings.sh` 手動驗 |
| SCN-005 | 步驟 1 的標頭擷取；步驟 4 的 CI Parity 全套回歸 |
| SCN-006 | 單元測試覆蓋四種 Content-Type；`test-http-api.sh` 端到端驗四種 Content-Type 的 200 與 415 |
| SCN-007 | `test-http-api.sh` 既有的 `POST /v1/wiki/build`（沒有 Content-Type）照樣通過，issue-51 段落另有一次明確斷言 |
| SCN-008 | `test-http-api.sh` 以 `--host 0.0.0.0` 啟動另一個伺服器，Host 為服務名稱時回 200、帶 Origin 時回 403 |
| SCN-009 | 靜態檢查：步驟 5 的 grep、`release:docs-check` 與人工閱讀（不改變可觀察行為，記等價證據） |

新斷言放在 `test-http-api.sh`：它是 `docs/agents/project.md` 為 HTTP 端點契約登記的腳本，屬 http-mcp 組，不必新增腳本、改 CI 與 `AGENTS.md` 測試清單。issue-50 也在同一支腳本加綁定位址段落，rebase 時兩段要分開、各自起伺服器。

## 檢查清單

- [x] SCN-001～SCN-009 已核准，TBD-1～TBD-5 已定案，TBD-4 有答案或使用者明確接受沒有答案
- [x] issue-50 已併入 `main`，本分支已 rebase
- [x] 步驟 1 的判準對照（手動 `Origin` 記得到）有記錄
- [x] 改 `createServer` 前跑過 GitNexus impact；提交前跑過 `detect_changes`（worktree 不在索引內，`detect_changes` 回 0 不算證據，改以 `git diff --stat main...HEAD` 核對範圍）
- [x] 每個會改變行為的步驟都有紅綠重構證據
- [x] 既有腳本沒有為了遷就規則而改請求標頭
- [x] 文件與 commit 訊息只用代稱 `downstream-http-sidecar`
- [x] 本輪不推送、不合併、不發版
- [x] review-3a34aa6 決定要修的 TBD-9～TBD-12 已修，SCN-004、SCN-009 已重新核准（步驟 6）
- [x] review-365e8d3 的 MUST FIX（TBD-14）已修，測試改用呼叫端實際送出的 Host（步驟 7）
