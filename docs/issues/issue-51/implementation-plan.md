# Issue 51 實作計畫：一般模式 HTTP API 擋下瀏覽器的跨來源請求與 DNS rebinding

## 前置分析與設計方案

### 1. 現況摘要（2026-12-11 實查）

細節見 [README.md](./README.md#調查結果)。與設計直接相關的四點：

- `createServer(core)`（`src/server.ts`）的 handler 依序比對 method 與 pathname，請求進來後沒有任何共用的前置檢查。加檢查只需要在路由比對之前插入一段，不必改各端點。
- 讀 body 的端點經 `readValidatedBody()` 或 `readBody()`，兩者都不看 `Content-Type`；`/v1/wiki/build` 與 `.../dismiss` 不讀 body。
- repo 內呼叫端：有 body 的 POST 都送 `application/json`，沒有呼叫端送 `Origin`，Host 都是 `localhost` 或 `127.0.0.1` 加 port。Node `fetch` 實際送出的標頭待步驟 1 確認。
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
  - 放在 `src/server.ts` 或旁邊的小模組，不進 `src/core/`。
- **在 `createServer` 的路由比對前呼叫**：
  - Origin 與 Host 不需要 body，在讀 body 前判斷。
  - Content-Type 規則需要知道有沒有 body：以 `Content-Length` 或 `Transfer-Encoding` 判斷，避免為了判斷而先讀 body。
  - 被拒時以既有 `sendError()` 回應（TBD-5），不呼叫 core。
- **綁定位址**：`createServer` 需要知道是否綁在 loopback。issue-50 的 `startServer` 已解析位址，傳一個布林或位址給 `createServer` 即可。`scripts/ui-http-driver.mts` 等直接呼叫 `startServer` 的地方依 GitNexus impact 結果調整。

### 4. 相容性影響

- **repo 內**：依盤點不受影響（SCN-005）。
  - 3 個沒有 body、沒有 Content-Type 的測試呼叫，在建議的 TBD-3 (b) 下放行；採 (c) 時要改這 3 處，等於改了既有測試。
  - 步驟 1 會確認 Node `fetch` 不自動加 `Origin`；若會加，TBD-1 的建議不成立，要回到使用者。
- **`downstream-http-sidecar`**：依 TBD-4（2026-12-11 協調者檢視原始碼）不受影響：
  - 它以服務名稱連入，但綁在非 loopback，TBD-2 (a) 下不檢查 Host。
  - 有 body 的請求送 `application/json`，TBD-3 (b) 放行；沒有 body 的請求不帶 Content-Type，也放行。
  - 沒有瀏覽器端程式直接呼叫，原始碼不設定 `Origin`；它用 `fetch` 送的 GET `/v1/health` 會不會被自動加上 `Origin`，由步驟 1 確認。
- **其他使用者自寫的整合**：自行加 `Origin`，或送非 JSON Content-Type 的呼叫端會被拒。由 CHANGELOG 的 Breaking 段落說明（SCN-009）。

### 5. 使用方式對照

| 情境 | 變更前 | 變更後 |
|---|---|---|
| SDK、adapter、hooks | 正常 | 不變 |
| `curl -X POST ... -H 'Content-Type: application/json' -d '{...}'` | 200 | 不變 |
| 瀏覽器網頁對 `http://localhost:3917` 送 `text/plain` POST | 200，寫入記憶 | 403，不執行 |
| DNS rebinding 後以攻擊者網域讀 `/v1/brief` | 200，讀得到記憶 | 403（綁在 loopback 時） |
| 容器內以 `http://memoria:3917` 連入（`--host 0.0.0.0`） | 200 | 不變（依 TBD-2 (a)） |

## 風險與首要驗證

引用 [README.md](./README.md#風險與首要驗證)：風險 High，最大風險是規則擋下合法呼叫端或沒擋住瀏覽器；首要驗證是步驟 1 的契約探測，排在所有實作之前。

## 實作步驟

> SCN-001～SCN-009 於 2026-12-11 核准，TBD-1～TBD-8 已解決（見 [README.md](./README.md#gherkin-核准紀錄)）。步驟 2 之後都要等 issue-50 併入 `main`、本分支 rebase 之後才可執行。步驟 1 只做探測、不改產品程式，用來確認已定案的 TBD-1～TBD-3 的前提成立；結果推翻任何一項時，停下來交給使用者，不自行改驗收劇本。

1. 📝 **步驟 1：標頭契約探測（首要驗證）**（支援 SCN-003、SCN-005；定案 TBD-1～TBD-3 的前提）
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
2. 📝 **步驟 2：請求檢查的純函式**（SCN-001、SCN-002、SCN-004、SCN-006、SCN-007 的判斷部分）
   - 相依：步驟 1；issue-50 已併入 `main` 且本分支已 rebase（TBD-1～TBD-3、TBD-5 與相關 Scenario 已於 2026-12-11 核准）。
   - 產出：`checkRequest` 純函式；`tests/` 下的 `node:test` 單元測試。
   - 完成判準：
     - 改 `createServer` 前先跑 `gitnexus_impact`，回報影響範圍。
     - 紅燈：單元測試因目標行為失敗，不是 import 錯誤。
     - 測試覆蓋：`Origin` 有、無、`null`；SCN-004 的五個 Host；SCN-006 的四種 Content-Type；沒有 body 的 POST。期望值是寫死的字面值。
     - `pnpm run check`、`pnpm run test:unit` 通過。
3. 📝 **步驟 3：接進 `createServer` 與端到端測試**（SCN-001～SCN-004、SCN-006～SCN-008）
   - 相依：步驟 2。
   - 產出：`src/server.ts`（視 TBD-2 另改 `src/cli/commands/serve.ts`）；`scripts/test-http-api.sh` 新增「cross-origin guard」段落。
   - 完成判準：
     - 外迴圈紅燈：新段落先在改動前的程式上跑，SCN-001 因回 200 而失敗。
     - SCN-002 每一列先記下狀態，送出被拒的請求後再比對，確認沒有寫入；`/v1/sources` 那一列用暫存檔，不碰真實檔案。
     - SCN-004 以 curl 的 `-H 'Host: ...'` 模擬 DNS rebinding。
     - SCN-008 以 issue-50 的 `--host 0.0.0.0` 啟動。
     - SCN-003 不放進 CI：在本機以 headless Chrome 跑步驟 1 的攻擊頁，對實作後的伺服器重跑，記錄三個請求都回 403、狀態沒變。CI 沒有瀏覽器 job，這一項是手動證據，在 README 揭露。
     - mutation：拿掉 Origin 檢查，SCN-001 與 SCN-002 必須失敗。
4. 📝 **步驟 4：既有回歸**（SCN-005）
   - 相依：步驟 3。
   - 產出：本步驟的證據段。
   - 完成判準：
     - 依根目錄 `AGENTS.md`「CI Parity Checklist」跑 static 與五個 E2E 組，以及 npm-install job 的 Linux 腳本；依 project.md 地雷 M-4 清掉環境變數後執行。
     - 沒有修改任何既有腳本送出的請求標頭；有腳本被擋就停下回報，不改測試遷就規則。
     - SDK 與三個 adapter 由 `test-claude-code-adapter`、`test-codex-adapter`、`test-antigravity-adapter`、`test-http-api` 覆蓋。
     - 推上分支跑 CI 不在本輪範圍，留到推送時補。
5. 📝 **步驟 5：常青文件、CHANGELOG 與回連**（SCN-009）
   - 相依：步驟 3；TBD-7 定案影響 CHANGELOG 寫法。
   - 產出：README `## 涉及檔案` 的「文件」小節列出的檔案；本 issue README 概述裡指向 issue-50 的文字改成相對連結。
   - 完成判準：
     - `grep -n "403\|415"` 在 `docs/API.md` 與 `.zh-TW.md` 的一般模式段落有結果；人工閱讀改寫的段落。
     - 中英文內容一致。
     - `pnpm run release:docs-check` 通過。

## 測試策略

| 驗收編號 | 測試層級與策略 |
| --- | --- |
| SCN-001 | `scripts/test-http-api.sh` cross-origin guard 段落：重現協調者的實測請求，斷言 403 與 telemetry 筆數不變 |
| SCN-002 | 同一段落逐列送出、前後比對狀態；判斷規則另由單元測試覆蓋 |
| SCN-003 | 手動證據：headless Chrome 跑攻擊頁（步驟 1 的探測、步驟 3 的重跑）；CI 沒有瀏覽器 job |
| SCN-004 | 單元測試覆蓋五個 Host；`test-http-api.sh` 以 `-H 'Host: ...'` 端到端驗 403 與 200 |
| SCN-005 | 步驟 1 的標頭擷取；步驟 4 的 CI Parity 全套回歸 |
| SCN-006 | 單元測試覆蓋四種 Content-Type；`test-http-api.sh` 端到端驗 `text/plain` 回 415（TBD-3 採用時） |
| SCN-007 | `test-http-api.sh` 既有的 `POST /v1/wiki/build`（沒有 Content-Type）照樣通過 |
| SCN-008 | `test-http-api.sh` 以 `--host 0.0.0.0` 啟動另一個伺服器，Host 為服務名稱時回 200、帶 Origin 時回 403 |
| SCN-009 | 靜態檢查：步驟 5 的 grep、`release:docs-check` 與人工閱讀（不改變可觀察行為，記等價證據） |

新斷言放在 `test-http-api.sh`：它是 `docs/agents/project.md` 為 HTTP 端點契約登記的腳本，屬 http-mcp 組，不必新增腳本、改 CI 與 `AGENTS.md` 測試清單。issue-50 也在同一支腳本加綁定位址段落，rebase 時兩段要分開、各自起伺服器。

## 檢查清單

- [x] SCN-001～SCN-009 已核准，TBD-1～TBD-5 已定案，TBD-4 有答案或使用者明確接受沒有答案
- [ ] issue-50 已併入 `main`，本分支已 rebase
- [ ] 步驟 1 的判準對照（手動 `Origin` 記得到）有記錄
- [ ] 改 `createServer` 前跑過 GitNexus impact；提交前跑過 `detect_changes`
- [ ] 每個會改變行為的步驟都有紅綠重構證據
- [ ] 既有腳本沒有為了遷就規則而改請求標頭
- [ ] 文件與 commit 訊息只用代稱 `downstream-http-sidecar`
- [ ] 本輪不推送、不合併、不發版
