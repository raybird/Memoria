# HTTP API 參考

[English](API.md) ｜ **繁體中文** · [README](../README.zh-TW.md)

最後驗證：2026-12-29，對照 issue-54 原始碼（recall hit 的 `supersedes_count`）；2026-12-17 對照 issue-53 原始碼（recall meta 與被取代的記憶）；2026-11-26 對照 issue-39 原始碼（outcome 的 `used`）、issue-38 原始碼（`/v1/brief` repository 的 `unscanned_tags`）、CLI help 與文件檢查；啟動說明的監聽位址於 2026-12-11 對照 issue-50 原始碼；會拒絕的請求於 2026-12-11 對照 issue-51 原始碼。

這是本地 HTTP 介面；啟動與背景服務設定見 [安裝指南](INSTALL.md)。

## 快速使用

```bash
memoria serve --port 3917
```

在另一個 terminal 檢查健康狀態並召回記憶：

```bash
curl -sf http://localhost:3917/v1/health
curl -sS -X POST http://localhost:3917/v1/recall \
  -H 'Content-Type: application/json' \
  -d '{"query":"SQLite migration","top_k":5,"project":"Memoria"}'
```

`POST /v1/remember` 接受完整 SessionData，範例見 [session.sample.json](../examples/session.sample.json)；單筆文字筆記可用 [CLI 的 remember](CLI.zh-TW.md)。

## 端點與回傳格式

啟動：`memoria serve` (port 3917，可用 `MEMORIA_PORT` 覆寫)。只監聽 `127.0.0.1`；用 `--host <ip>` 或 `MEMORIA_HOST`（旗標優先，空字串視同未設定）開放到其他位址，例如給其他容器呼叫的容器設 `MEMORIA_HOST=0.0.0.0`。API 沒有認證，見[維運指南](OPERATIONS.md#http-server-exposure)。

| Method | Path | 說明 |
|--------|------|------|
| `GET`  | `/v1/health` | 健康檢查 |
| `GET`  | `/v1/stats` | 統計 |
| `GET`  | `/v1/telemetry/recall` | Recall 路由遙測 + confidence×utility 校準（query: `window`、`limit`；`zero_utility=true` 只列回報無用或零命中的召回，這份清單不含校準）。列上的 `query_text` 只在開啟 `telemetry.storeQueryText` 時出現 |
| `GET`  | `/v1/brief` | 編譯 brief：結構化資料與已渲染 markdown（query: `project`, `days`, `top_k`）；不寫入 `BRIEF.md` |
| `POST` | `/v1/remember` | 寫入記憶 (body: SessionData; optional `scope`) |
| `POST` | `/v1/recall` | 檢索記憶 (body: `{query, top_k?, project?, scope?, mode?}`；`mode:'vector'` = 選用語意召回，需 `LIBSQL_URL` + `skills/memoria-vector`，不可用時降級字面召回) |
| `POST` | `/v1/recall/:id/outcome` | 回報召回效用 (body: `{signal, utility_score?, used?, hits?}`；UFL 寫回 + per-memory 歸因) |
| `POST` | `/v1/sources` | 匯入 markdown/text source |
| `GET`  | `/v1/sources` | 列出 raw sources |
| `POST` | `/v1/wiki/build` | 重建 compiled wiki special pages |
| `POST` | `/v1/wiki/file-query` | 將高價值 query 回寫成 wiki page |
| `POST` | `/v1/wiki/lint` | 執行 wiki governance lint |
| `GET`  | `/v1/sessions/:id/summary` | 會話摘要 |
| `POST` | `/v1/repos` | 註冊 git repository（唯讀觀察） |
| `GET`  | `/v1/repos` | 列出受觀察的 repositories |
| `GET`  | `/v1/repos/:ref/status` | Registry + 即時 git 狀態 |
| `POST` | `/v1/repos/:ref/sync` | 增量掃描（`{generate_summaries?, dry_run?, ...}`）；另一個程式持有同一個 repository 的 sync 租約超過 `MEMORIA_REPO_SYNC_WAIT_MS` 時回 `409` `repository_sync_busy`，什麼都不寫 |
| `POST` | `/v1/repos/:ref/summarize` | 摘要 branch/range/merge/tag |
| `GET`  | `/v1/repos/:ref/summaries/pending` | 等待 agent 增強的摘要請求 |
| `POST` | `/v1/repos/:ref/summaries/:summaryId` | Agent 摘要回寫。寫回 merge 或 release 時，一併略過它涵蓋的 pending commit range 骨架，並回報 `dismissed_covered`。`promotion` 說明摘要是否進入 recall：`promoted`、`updated`、`not_eligible`、`already_promoted`，或 `failed` 並附 `promotion_error`（摘要本身都已寫入；`promoted` 只有在 `promoted` 時為 true）。重新寫回已在 recall 的摘要會更新它的記憶（`updated`）：decision 依文字比對，文字相同的沿用 id、效用與標記，不再列出的標記為已取代而不刪除；`already_promoted` 表示沒有任何更動 |
| `POST` | `/v1/repos/:ref/summaries/:summaryId/dismiss` | 略過一筆 pending 摘要（不自動促升；之後 `--submit` 或明確的 `--promote` 仍可讓它進 recall；已是 enriched 或已在 recall 時回 `409`） |
| `POST` | `/v1/repos/:ref/summaries/dismiss` | 依 `{types}` 批次略過 pending 摘要；已在 recall 的會跳過（`skipped_promoted`） |

所有回傳皆為 `MemoriaResult<T>` 信封格式（含 `evidence[]`、`confidence`、`latency_ms`）。

### 伺服器會拒絕的請求

一般模式的 `serve`（不帶 `--ui`）在路由之前拒絕瀏覽器裡的網頁送得出來的請求，讓你開著的網頁無法寫入或讀出記憶（issue-51）：

| 請求 | 狀態碼 | `error` 開頭 |
|---|---|---|
| 帶任何 `Origin` 標頭，不分方法與路徑（含 `Origin: null`）。瀏覽器會在每個能寫入的跨來源請求，以及同源的 `POST` 加上它 | `403` | `Forbidden: cross-origin request rejected` |
| 伺服器綁在 loopback 位址（預設的 `127.0.0.1`、`::1`，或 `127.0.0.2` 這類其他位址）時，`Host` 的名稱不是 `localhost`、`127.0.0.1`、`[::1]`，也不是綁定位址。綁定位址接受兩種寫法：啟動訊息印出的（例如 `127.0.0.2` 或 `[::ffff:127.0.0.1]`），以及 URL 改寫後的，也就是 `fetch`、SDK 與瀏覽器照印出的網址送出的 Host（`[::ffff:127.0.0.1]` 會變成 `[::ffff:7f00:1]`）。只比對名稱、不分大小寫，不比對埠號，所以經 SSH 通道或 port-forward 從其他本機埠連線也可以，但埠號必須是數字。其他寫法（`127.1`、`0x7f000001`、展開的 IPv6、其他 `127.x.x.x`）會被拒。DNS rebinding 的網頁在這裡送的是它自己的網域。沒有 `Host` 的請求放行 | `403` | `Forbidden: Host header` |
| 有 body 的 `POST`，`Content-Type` 沒有或不是 `application/json`（可以帶 `; charset=utf-8` 這類參數）。沒有 body 的 `POST`（例如 `/v1/wiki/build`）不需要 `Content-Type` | `415` | `Unsupported Media Type` |

依上表順序檢查，在讀 body 之前完成，被拒的請求不會改變任何東西。回應是 `{ok: false, error}`，沒有 `meta`，與既有的 `400`、`404`、`413` 相同。伺服器綁在非 loopback 位址（`--host 0.0.0.0` 或 `MEMORIA_HOST`）時不檢查 `Host`，因為其他容器以服務名稱連入；`Origin` 與 `Content-Type` 的檢查照舊。殘餘風險見[維運指南](OPERATIONS.md#http-server-exposure)。

瀏覽器以外的呼叫端只要不送 `Origin` 標頭、透過 `localhost`、`127.0.0.1`、`[::1]` 或 `serve` 印出的網址連線，埠號是伺服器的或轉發過的都可以（用戶端會送出相符的 `Host`），並以 `application/json` 送 JSON body，就不需要任何修改。SDK、`memoria adapter` 與它的 hooks、本文件的 curl 範例都符合。

`top_k`（`POST /v1/recall`、`POST /v1/wiki/file-query` 的 body，以及 `GET /v1/brief` 的查詢參數）必須是 1～100 的整數，超出範圍或不是整數的數字回 `400` 並指出 `top_k` 與範圍，和 CLI 的 `--top-k` 同一規則（body 裡不是數字的值會先被型別檢查擋下，同樣回 `400`）；省略時沿用該端點的預設值。

`confidence` 是 `0–1` **或 `null`**；recall 回傳另帶 `confidence_basis` 說明這個值從何而來：
`lexical_coverage`（查詢 token 在首位命中的覆蓋率）、`no_hits`（沒有任何命中，`confidence` 為 `0`）、
`unavailable`（首位命中僅來自語意索引，字面匹配品質無從衡量，`confidence` 為 `null`——意思是
「無法評估」，不是「匹配很差」）。只有 opt-in 的 vector route 會產生 `null`。

recall 的 meta 另有兩個欄位說明查得少的原因，各自只在適用時出現：

- `vector_hits`：`mode:"vector"` 且 helper 有回應時，語意路由在融合前提供了幾則記憶。計算單位和 `data`
  相同：一則筆記的 session 與 event 兩列算一則，被取代的記憶不算（帶 `include_superseded` 時才算）；
  觸發補位（合併成對筆記後不足 `top_k`）時，算的是那一輪用的 `2 × top_k` 視窗。`0` 表示語意查詢跑了
  但沒有提供任何記憶給結果。這件事要看 `vector_hits`，不要看 `route_mode`：這時的標籤是 `keyword`，
  和沒有要求語意路由的召回一樣。降級（`vector_unavailable`、`vector_timeout`）時沒有這個欄位，因為 `route_mode`
  已經說明了原因。
- `project_known`：帶 `project` 過濾時，這個 project 有沒有任何記憶。`false` 且 0 筆表示名稱錯了或沒有
  登記，不是沒有相關記憶。檢查本身失敗時不放這個欄位，recall 照常回傳。

被取代的記憶在各路由取 `top_k` 之前就排除，名額由現行記憶補上；`route_mode`、`fallback_used` 與
`vector_hits` 也只依現行記憶計算（issue-53）。仍有一個限制：helper 一次最多回索引裡的 100 筆，一則記憶
可能佔其中數筆。被取代的記憶佔滿這 100 筆時，只靠語意索引找得到的記憶仍可能沒有回傳。`top_k` 越大，
餘額越少，約 34 以上就沒有餘額。

取代過其他記憶的 hit 帶 `supersedes_count`：直接與更早取代過幾則，一則筆記的 session 與 event 兩列算一則
（issue-54）。沒取代過別人的 hit 沒有這個欄位；它不影響排序與其他欄位。被取代的內容用 CLI 的
`memoria history <id>` 查看，沒有對應的 HTTP 端點。

資料根還沒有資料庫（`data: []`、`confidence: 0`），或查詢太短而略過（`route_mode: "skipped"`）時，
兩個欄位都不會出現。

`route_mode` 與其他欄位的值都不變，`routeUtility` 的分組不受影響。

狀態類記憶（以 `remember --verify` 寫入）的 hit 帶 `verify`：重新查證它的唯讀命令，原樣保留；截至日期
就是該 hit 自己的 `timestamp`。`/v1/brief` 的決策項帶同樣的 `verify`，高效用項與常駐項帶 `verify`
與 `verify_as_of`，渲染出的 `markdown` 在這些項目下方加一行 `截至 <日期>；據以行動前先跑 <命令>`，
並在統計行之後加一行固定說明何時該跑（至少有一行查證行時才出現）。其他記憶都沒有這個欄位。
伺服器只儲存與回傳命令，從不執行。

`/v1/brief` 的每個 repository 帶 `unscanned_commits`：上次 sync 之後、登記的預設分支與 tag 上的提交數
（沒有登記預設分支或本機沒有該分支時算所有分支）；以及 `unscanned_tags`：還沒被 sync 看過的本機 tag，
依 tag 的日期由新到舊（輕量 tag 用它指向的提交的日期）。量不到時兩者都是 `null`，例如登記的路徑已不是這個 repository。markdown 在該 repository 那行
最多列出 3 個 tag。

`POST /v1/recall/:id/outcome` 記錄的是 `utility_score`；`used` 只在沒有 `utility_score` 時用來推算分數
（`true` 為 1、`false` 為 0）。`hits[]` 決定效用歸到哪些記憶，沒有它時任何記憶的效用都不變。

## UI 模式 API

以下路由只由 `serve --ui` 的確切 loopback origin 提供，JSON 回應維持 `MemoriaResult<T>`。未知 Host／Origin 與跨來源資料請求回傳 403；唯一導航例外是無 Origin、目的為頂層 document 的 GET `/ui/`，只回傳不含記憶的靜態外殼。腳本、iframe 與資料 API 不適用例外。除明確搜尋外，非 GET 請求均回傳 405，不提供業務寫入路由。

| 方法 | 路由 | 契約 |
| --- | --- | --- |
| GET | `/v1/memory-facets` | 由 registry 與全部 session project 取得 `repositories`、`environment_projects` |
| GET | `/v1/memories` | `type=decision\|skill\|session`（預設 decision）、`project` 或 `environment=true`、`durable`、`include_superseded`、`page`（從 1 起）、`page_size`（1～50）；回傳 `{items,total,page,page_size}` |
| GET | `/v1/memories/:ref` | 完整內容、理由、原文、scope、標記、父 session 與 Git 來源；可用 `type` 區分同 ID 的不同類型；不存在為 404 |
| POST | `/v1/ui/search` | `{query,mode?:"keyword"\|"vector",project?,environment?,include_superseded?}`；查詢最多 2000 字、請求最多 16 KiB、回傳最多 50 個跨類型結果與 recall 路由 metadata |
| GET | `/v1/brief` | 既有結構化 `BriefData`，接受 `project`；略過初始化且不寫 BRIEF.md |

布林值限 `true`／`false`；頁碼限正整數。非法篩選或 JSON 回傳 400，搜尋請求超過 16 KiB 回傳 413。列表按實際時間與 ID 倒序，翻頁期間若另有寫入，後續頁面可能變動。標記屬於原始 ref；決策／技能列表讀取原始事件，不把 skills 彙整表或向量實體當成同一計數。共用搜尋先按各未註冊 project 限定範圍再取 top-k，最後合併；每次 scoped recall 可能記錄本地路由遙測，不自動回報效用。

`/ui/`、`/ui/style.css`、`/ui/app.js` 為內嵌資產。CSP 限制資源與資料請求為同源並禁止被框架嵌入；不提供任意檔案、原始 DB 或其他 API。資產與資料均使用 `Cache-Control: no-store` 與 `Referrer-Policy: no-referrer`。私人內容可由本機擁有者閱讀；此模式不是多人授權系統。
