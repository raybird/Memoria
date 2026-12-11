# Issue 51 - 一般模式 HTTP API 擋下瀏覽器的跨來源請求與 DNS rebinding

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

`memoria serve` 一般模式（不帶 `--ui`）的 HTTP API 不檢查任何請求標頭。issue-50 把預設監聽位址縮到 `127.0.0.1` 之後，其他機器連不進來了，但這台機器的瀏覽器仍然連得到：使用者開著的任何網頁都能對 `http://localhost:3917` 送跨來源的寫入請求。寫進記憶的內容之後會被 agent 當成脈絡讀進去（recall、brief、hooks 的 `additionalContext`），所以這是一條把外部內容注入 agent 的路徑。

本 issue 來自 [issue-50](../issue-50/README.md) 的 TBD-8。2026-12-11 使用者把 issue-50 TBD-8 定案為「另開 issue 追蹤」（經協調者轉述），本 issue 回應該項。

目標：讓瀏覽器裡的網頁無法透過一般模式 HTTP API 寫入或讀出記憶，同時讓 repo 內的既有呼叫端（SDK、adapter、hooks、測試腳本、文件範例）不改標頭就能照常使用。

不做：
- 不加認證（token、帳密）、CORS 開放或 rate limiting。
- 不改 `--ui` 模式的 router（`src/ui/router.ts`）。它已經有 Host、Origin、`Sec-Fetch-Site` 檢查，本 issue 只拿它當對照。
- 不改端點路徑、請求 schema 與成功回應的格式；只新增「拒絕」這一種結果。
- 不發版；版本層級見 TBD-7。

## 現況

**現行 review**: review-6d0b2f9.md

| 外部狀態 | 查證命令 | 上次結果 | 查證日期 |
|---|---|---|---|
| issue-50 的實作併入 main（步驟 2 起的前置條件；命令有輸出即已併入） | `git log main --oneline --grep "issue-50" -- src/` | 已併入：`cb1d114`、`a01decb`；main 在 `38dcf83`，也是本分支與 main 的 merge-base | 2026-12-12 |
| 推送 main 後 GitHub CI（ubuntu-latest）的結果。CI 會跑 `tests/request-guard.test.ts`（static 與 min-node-smoke 的 `test:unit`）與 http-mcp 組 `scripts/test-http-api.sh` 的 issue-51 段落，含綁 `::ffff:127.0.0.1` 時的 `fetch` 與 adapter 檢查，需要 runner 的 loopback 支援 IPv4 對應位址；瀏覽器驗證與 Node 22.16.0 的 SDK 呼叫靠本機證據（實作計畫步驟 3、4、6、7）。只需記錄，不是待觀察項目 | `gh run list --branch main --workflow CI --limit 1` | run 48825356222（main 於 `e7da3c8`）success，十個工作全部 success；http-mcp 組的紀錄有 issue-51 SCN-001、SCN-002、SCN-004（含綁 127.0.0.2 與綁 `::ffff:127.0.0.1` 兩個區塊）、SCN-006、SCN-007、SCN-008 各段與最後的 `[http] ok`；`::ffff:127.0.0.1` 那段 curl 回 200、`fetch`（Host 為 URL 改寫後的寫法）回 200、adapter 帶出記憶、`localhost:9000` 回 200、`evil.example` 回 403，ubuntu-latest 的 loopback 支援 IPv4 對應位址綁定 | 2026-12-12 |

## 調查結果

2026-12-11 實查（`main` 於 `deadc1c`）。「已實測」是協調者實際送過請求；「依程式推論」只讀了程式，沒有送請求。

- **已實測**：帶 `Origin: https://evil.example`、`Content-Type: text/plain` 的 POST `/v1/recall` 回 200。
- **依程式推論：所有讀 body 的端點都不看 Content-Type**。`readValidatedBody()`（`src/server.ts`）把 body 當 UTF-8 字串直接 `JSON.parse`，不讀 `Content-Type`。走這條路徑的寫入端點：
  - `POST /v1/remember`
  - `POST /v1/sources`
  - `POST /v1/wiki/file-query`、`POST /v1/wiki/lint`
  - `POST /v1/recall/{id}/outcome`
  - `POST /v1/repos`、`POST /v1/repos/{ref}/sync`、`POST /v1/repos/{ref}/summarize`、`POST /v1/repos/{ref}/summaries/dismiss`
  - `POST /v1/repos/{ref}/summaries/{summaryId}` 自己呼叫 `readBody()` 再 `JSON.parse`，同樣不看標頭。
  - 這些端點都沒有逐一實測。
- **依程式推論：兩個端點完全不讀 body**：`POST /v1/wiki/build` 與 `POST /v1/repos/{ref}/summaries/{summaryId}/dismiss`。任何 Content-Type、甚至沒有 body 的 POST 都會執行。
- **依程式推論：`POST /v1/sources` 會讀伺服器上的任意檔案**。`importSource()`（`src/core/source-import.ts`）對 body 的 `filePath` 做 `path.resolve` 後 `fs.readFile`，內容匯入成 source。所以跨來源的網頁能讓伺服器把本機任意可讀檔案寫進記憶庫。`POST /v1/repos` 同樣接受任意路徑並登記成觀察中的 repository。
- **不觸發 preflight 的寫入方式**：瀏覽器對「simple request」（POST，Content-Type 為 `text/plain`、`application/x-www-form-urlencoded` 或 `multipart/form-data`，沒有自訂標頭）不先送 preflight，直接送出請求。伺服器不檢查 Content-Type，所以 `text/plain` 的 JSON body 會被接受；HTML 表單（`enctype="text/plain"`）也組得出合法 JSON。這一點是依瀏覽器規範與上述程式推論，瀏覽器端的實際行為由實作計畫步驟 1 實測：2026-12-11 Chrome 159 的 `no-cors` fetch 與 `text/plain` 表單都送出了請求，表單組出的 body 能被 `JSON.parse` 解析。
- **跨來源讀不到回應，但 DNS rebinding 可以**：
  - 依程式推論：伺服器從不送 `Access-Control-Allow-Origin`，所以一般跨來源網頁的 JavaScript 讀不到回應內容，只能「盲寫」。
  - DNS rebinding 讓攻擊者的網域解析到 `127.0.0.1`。這時瀏覽器把請求當成同源，可以讀回應：`GET /v1/brief`、`GET /v1/sessions/{id}/summary`、`GET /v1/repos/{ref}/summaries/pending?with_diff=true` 都會把記憶或 diff 讀出去。這類請求的 `Host` 標頭是攻擊者的網域；伺服器目前不檢查 `Host`。
- **repo 內呼叫端送出的標頭（依程式與腳本盤點，步驟 1 以實際擷取確認）**：
  - SDK `MemoriaClient`（`src/sdk.ts`）：POST 一律送 `Content-Type: application/json` 與 JSON body；`dismissSummary` 送 `{}`。GET 不帶 body、不設標頭。沒有設定 `Origin`。步驟 1（2026-12-11）實測 Node 內建 `fetch` 在 22.16.0 與 22.20.0 都不會自己加 `Origin`（[證據](./implementation-plan.md#實作步驟)）。
  - adapter（`src/adapter/`）：claude-code、codex、antigravity、opencode 都透過 SDK 連線，自己沒有呼叫 `fetch`。`opencode-adapter.ts` 註解裡的 curl 範例帶 `Content-Type: application/json`。
  - 測試腳本：把續行合併後，以文字比對盤點 `scripts/test-*.sh` 的 curl POST，共 72 個有 body 的呼叫，全部帶 `Content-Type: application/json`。包在函式或變數裡的呼叫可能漏算，最終以實作計畫步驟 4 的全套回歸為準。沒有 body 的有 3 個，都沒帶 Content-Type：`test-http-api.sh` 的 `POST /v1/wiki/build`，以及 `test-repo-promotion.sh` 的兩個 `.../dismiss`。沒有任何腳本送 `Origin`；Host 都是 `localhost:{port}`。
  - `scripts/ui-http-driver.mts` 對一般模式送的 `POST /v1/remember` 帶 `Content-Type: application/json`，Host 是 `127.0.0.1:{port}`。
  - 文件範例：`docs/API.md` 與 `.zh-TW.md`、`docs/OPERATIONS.md`、`docs/INSTALL.md`、`docs/INTEGRATIONS.md` 與 `.zh-TW.md`、根目錄 `AGENTS.md`、`README.md`、`docs/CLI.md` 裡的 curl POST 都帶 `Content-Type: application/json`。
  - `downstream-http-sidecar` 送哪些標頭（Content-Type、有沒有 Origin、Host 是什麼）在本 repo 查不到。2026-12-11 協調者唯讀檢視它的原始碼，結果記在 TBD-4。
- **UI 模式的對照**：`src/ui/router.ts` 要求連線的本機位址是 `127.0.0.1`、`Host` 等於 `127.0.0.1:{port}`、`Origin` 不存在或等於自己，`Sec-Fetch-Site` 只接受 `same-origin` 與 `none`；只有頂層導覽到 `/ui/` 例外。不符時回 403。一般模式沒有其中任何一項。
- **錯誤回應格式**：一般模式的 `sendError()` 回 `{ok: false, error}`，沒有 `meta`、`evidence`。既有的 400、404、413 都用這個格式。

## 與 issue-50 的關係

- 兩個 issue 都改 `src/server.ts`。本 issue 的 Host 檢查需要知道伺服器綁在 loopback 還是明確指定的其他位址（TBD-2），這個判斷沿用 [issue-50](../issue-50/README.md) 的 `isLoopbackHost`，位址取自實際監聽的 socket。
- 順序：issue-50 先併入 `main`（2026-12-11，實作提交 `a01decb`、`cb1d114`），本 issue 的分支再 rebase 到它上面實作步驟 2 以後。
- 兩者都是破壞性變更。建議在同一個版本發布，下游只需要調整一次（TBD-7）。

## 關鍵差異

| 項目 | 變更前 | 變更後（2026-12-11 核准） |
|------|--------|--------|
| 帶 `Origin` 標頭的請求（瀏覽器的跨來源請求） | 照常處理 | 403，不執行（TBD-1） |
| `Host` 的名稱不是本機名稱也不是綁定位址的請求（DNS rebinding） | 照常處理 | 綁在 loopback 時 403，埠號不比對（TBD-2、TBD-9、TBD-10） |
| 非空 body 但 Content-Type 不是 JSON | 照常處理 | 415（TBD-3） |
| SDK、adapter、curl 範例、測試腳本 | 正常 | 不改標頭仍正常 |
| `--ui` 模式 | 已有 Host／Origin 防護 | 不變 |

## 涉及檔案

```text
src/
├── server.ts              # 已改：checkRequest、requestHasBody、bindFacts 與 createServer 的路由前檢查；綁定位址取自 server.address()
├── ui/router.ts           # 不可觸及：只作對照
├── sdk.ts、adapter/       # 不改：已送 application/json、不送 Origin（步驟 1 確認）
└── core/                  # 不可觸及
tests/
└── request-guard.test.ts  # 新增：Origin、Host、Content-Type 判斷的單元測試
scripts/
└── test-http-api.sh       # 已改：新增 issue-51 cross-origin guard 段落
docs/issues/issue-51/probe/ # 探測與手動證據腳本（步驟 1 的標頭擷取、SCN-003 的 Chrome、SCN-005 的呼叫端、TBD-9 的埠轉發、TBD-14 的 Host 寫法）
```

### 文件（依 `docs/agents/project.md`「HTTP 端點契約」列）
- `docs/API.md`、`docs/API.zh-TW.md` - 一般模式會拒絕哪些請求、狀態碼與錯誤訊息
- `AGENTS.md` - 「HTTP API (Phase 1)」段補上請求檢查與狀態碼
- `docs/OPERATIONS.md` - 「HTTP server exposure」補上瀏覽器跨來源與 DNS rebinding 的防護，以及綁到非 loopback 位址時的殘餘風險（TBD-2）
- `CHANGELOG.md` - `[Unreleased]` 記一筆 Breaking 與 Compatibility and upgrade

查過、預計不改：`docs/INTEGRATIONS.md` 與 `.zh-TW.md`、`docs/INSTALL.md`、`README.md`、`docs/CLI.md` 的範例都已送 `Content-Type: application/json`、不送 `Origin`；`skills/memoria-memory-sync/references/REFERENCE.md` 只有一個 GET 範例。

## Gherkin 驗收劇本

```gherkin
Feature: 一般模式 HTTP API 不接受瀏覽器的跨來源請求與 DNS rebinding，既有呼叫端照常使用

  Background:
    Given 一個已初始化的暫存 MEMORIA_HOME
    And memoria serve 以預設位址（127.0.0.1）在 port P 啟動

  @SCN-001
  Scenario: 協調者實測過的跨來源請求被拒
    When 送 POST /v1/recall，帶 Origin: https://evil.example 與 Content-Type: text/plain，body 是合法的 recall JSON
    Then 回 403，body 是 {"ok": false, "error": ...}，error 說明跨來源請求被拒
    And recall telemetry 的筆數沒有增加

  @SCN-002
  Scenario Outline: 每個寫入端點都拒絕帶 Origin 的請求，而且沒有留下任何寫入
    When 送 <request>，帶 Origin: <origin>
    Then 回 403
    And <state> 沒有改變

    Examples:
      | request                                        | origin               | state                          |
      | POST /v1/remember（JSON body）                 | https://evil.example | /v1/stats 的 sessions 與 events |
      | POST /v1/sources（filePath 指向暫存檔）        | https://evil.example | GET /v1/sources 的清單         |
      | POST /v1/recall/{id}/outcome                   | https://evil.example | 該 recall 的 utility           |
      | POST /v1/wiki/build（沒有 body）               | null                 | wiki 頁面的修改時間            |
      | POST /v1/wiki/file-query                       | https://evil.example | wiki 頁面清單                  |
      | POST /v1/repos（path 指向暫存 git repo）       | http://localhost:8080 | GET /v1/repos 的清單          |
      | POST /v1/repos/{ref}/summaries/{id}/dismiss    | https://evil.example | 該摘要的狀態                   |

  @SCN-003
  Scenario: 瀏覽器裡另一個來源的網頁寫不進記憶
    Given 一個由另一個本機 port 提供的網頁
    When 該網頁在 Chrome 中以三種方式對 http://localhost:P 送寫入：
      | fetch POST /v1/remember，mode no-cors，Content-Type text/plain，body 是 JSON |
      | HTML 表單 POST /v1/remember，enctype text/plain，組出 JSON body            |
      | fetch POST /v1/wiki/build，mode no-cors，沒有 body                         |
    Then 伺服器對三個請求都回 403
    And /v1/stats 的 sessions、events 與 wiki 頁面都沒有改變

  @SCN-004
  Scenario Outline: 綁在 loopback 時，Host 的名稱不是本機名稱也不是綁定位址的請求被拒（DNS rebinding），埠號不比對
    Given memoria serve 綁在 <bind> 的 port P（127.0.0.1 即 Background 的伺服器）
    When 送 GET /v1/brief，Host 為 <host>
    Then 回 <status>

    Examples:
      | bind      | host               | status |
      | 127.0.0.1 | evil.example:P     | 403    |
      | 127.0.0.1 | evil.example:9000  | 403    |
      | 127.0.0.1 | 127.0.0.1.nip.io:P | 403    |
      | 127.0.0.1 | 127.0.0.2:P        | 403    |
      | 127.0.0.1 | localhost:P        | 200    |
      | 127.0.0.1 | 127.0.0.1:P        | 200    |
      | 127.0.0.1 | [::1]:P            | 200    |
      | 127.0.0.1 | localhost:9000     | 200    |
      | 127.0.0.2 | 127.0.0.2:P        | 200    |
      | 127.0.0.2 | evil.example:P     | 403    |

  @SCN-005
  Scenario: repo 內既有呼叫端不改標頭就照常使用
    When SDK MemoriaClient、memoria adapter（claude-code、codex、antigravity）與文件裡的 curl 範例照現有寫法連線
    Then 讀寫都成功
    And CI Parity 清單的腳本不修改任何請求標頭就全部通過

  @SCN-006
  Scenario Outline: 有 body 的寫入要求 JSON 的 Content-Type（TBD-3 採用時）
    When 送沒有 Origin 的 POST /v1/remember，Content-Type 為 <content_type>，body 是合法 JSON
    Then 回 <status>

    Examples:
      | content_type                     | status |
      | application/json                 | 200    |
      | application/json; charset=utf-8  | 200    |
      | text/plain                       | 415    |
      | 沒有 Content-Type                | 415    |

  @SCN-007
  Scenario: 沒有 body 的 POST 不需要 Content-Type
    When 送沒有 Origin、沒有 Content-Type、沒有 body 的 POST /v1/wiki/build
    Then 回 200

  @SCN-008
  Scenario: 明確綁到非 loopback 位址時，Host 檢查依 TBD-2，Origin 檢查照舊
    Given memoria serve 以 --host 0.0.0.0 啟動
    When 送 GET /v1/health，Host 為 memoria:P（容器服務名稱）
    Then 回 200
    And 帶 Origin: https://evil.example 的 POST /v1/remember 仍回 403

  @SCN-009
  Scenario: 文件寫出新規則與升級方式
    When 讀 docs/API.md 與 .zh-TW.md、AGENTS.md 的 HTTP API 段、docs/OPERATIONS.md 的 HTTP server exposure
    Then 都寫明哪些請求會被拒、對應的狀態碼，以及非瀏覽器呼叫端不需要做任何改變的條件
    And 寫明綁在 loopback 時 Host 只比對名稱、不比對埠號（埠轉發照常可用），可用的名稱包含伺服器實際綁定的位址
    And OPERATIONS 寫明綁到非 loopback 位址時的殘餘風險
    And CHANGELOG.md 的 [Unreleased] 標為 Breaking，寫明自行送出 Origin 或非 JSON Content-Type 的呼叫端要怎麼改
```

## Gherkin 核准紀錄
- **核准 commit**: `be1e9ed`
- **核准來源**: 2026-12-11 協調者向使用者提問「issue-51 的驗收條件與待確認事項是否核准？」，附九條劇本的重點、「照文件的建議核准」的建議與 `downstream-http-sidecar` 標頭的調查結果，使用者回覆「51 核准」：核准 SCN-001～SCN-009（依 `e4b9543` 的寫法），TBD-1～TBD-8 照各列建議解決（經協調者轉述）。2026-12-11 規格修訂後重新核准：協調者轉述審查 review-3a34aa6 的兩項需決策（TBD-9 埠轉發換了本機埠會被擋、TBD-10 綁在其他 loopback 位址時自己印出的網址會被擋），提問「要照這個建議（第 1 題 B、第 2 題 A）修訂 issue-51 的驗收劇本並實作嗎？」，使用者回覆「好照建議」：重新核准 SCN-004 與 SCN-009；兩題選的是協調者的建議，不是 reviewer 的建議（經協調者轉述）

全部 Scenario 於 2026-12-11 核准

## 重構步驟概要
任務清單在 [implementation-plan.md](./implementation-plan.md#實作步驟)。

## 風險與首要驗證

- **最大風險**：防護規則擋下合法呼叫端，或者沒擋住瀏覽器。
  - 擋下合法呼叫端：`downstream-http-sidecar` 送的標頭在本 repo 查不到（TBD-4）。Node `fetch` 或某些 HTTP 用戶端若自動加上 `Origin`，SDK 與 adapter 會被自己的防護拒絕。這兩種情況都會讓 hooks 靜默失效，因為 adapter 是 fail-open。
  - 沒擋住瀏覽器：防護的前提是「瀏覽器的跨來源請求一定帶 `Origin`」。表單、`no-cors` fetch、沒有 body 的 POST 是否都帶，要以真的瀏覽器確認，不能只靠規範推論。
- **風險等級與理由**：High。這個 issue 改的是安全邊界，也是 HTTP 端點契約的破壞性變更（拒絕現在接受的請求）；核心外部行為（下游送的標頭、Node `fetch` 與瀏覽器實際送的標頭）尚未確認。
- **首要驗證**：主要實作前先做契約探測（實作計畫步驟 1），用一個只記錄標頭的本機伺服器擷取：
  - repo 內呼叫端實際送出的 `Origin`、`Host`、`Content-Type`：SDK 在 Node 22.16.0 與 22.20.0、adapter、curl。
  - headless Chrome 從另一個本機來源送 SCN-003 三種請求時的實際標頭。
  - 另向使用者取得 `downstream-http-sidecar` 的標頭（TBD-4，2026-12-11 已由協調者檢視原始碼取得）。
- **選擇理由**：風險來自「外部呼叫端與瀏覽器實際送什麼標頭」這個外部契約，契約驗證直接回答它，結果決定 TBD-1～TBD-3 的規則能不能成立；回歸測試只能證明 repo 內的腳本沒壞，無法回答瀏覽器與下游的問題。
- **完成證據**：
  - 每個呼叫端一列標頭紀錄。
  - Chrome 三種請求都帶非本機 `Origin` 的紀錄。
  - 一個對照組證明擷取器記得到 `Origin`：以 curl 手動加上 `Origin` 標頭的請求，紀錄中要看得到它。
  - TBD-4 有答案，或使用者明確接受在沒有答案的情況下推進。
- **CI 上的覆蓋**（2026-12-11）：
  - CI 會跑：`tests/request-guard.test.ts`（static job 與 min-node-smoke 的 `test:unit`），以及 `scripts/test-http-api.sh` 的 issue-51 段落（http-mcp 組，Ubuntu）。這一段沿用 issue-50 段落的 `ss` 與綁定輔助函式，不需要瀏覽器；SCN-008 以 curl 帶 `Host: memoria:P` 打 127.0.0.1 模擬容器服務名稱，不需要特定網路介面。SCN-004 綁 `127.0.0.2` 與 `::ffff:127.0.0.1` 的區塊也在這一段，Linux 的 loopback 介面涵蓋整個 `127.0.0.0/8`；這兩個區塊以 curl、Node `fetch` 與 adapter 連伺服器印出的網址（TBD-14）。
  - CI 不會跑：SCN-003 的瀏覽器情境與 DNS rebinding 的瀏覽器模擬，因為 CI 沒有 Chrome。這兩項靠本機手動證據：`probe/run-browser-check.sh`，改動前後各跑一次，結果記在實作計畫步驟 3。SCN-005 的 Node 22.16.0 SDK 呼叫同樣是本機手動證據（`probe/check-callers.sh`，步驟 4）；真的 TCP 轉發器經轉發埠連線也是（`probe/run-port-forward-check.sh`，步驟 6）；SDK 在兩個 Node 版本連 `::ffff:127.0.0.1` 綁定印出的網址與以原始 socket 逐一送 Host 寫法也是（`probe/check-callers.sh`、`probe/check-host-spellings.sh`，步驟 7）；CI 的 min-node-smoke 只跑 `test:unit` 與 `test-smoke`。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | Origin 規則。選項：(a) 只要帶 `Origin` 標頭就拒絕（含 `null` 與同源），套用到所有方法；(b) 只接受伺服器自己的來源（`http://localhost:{port}`、`http://127.0.0.1:{port}`、`http://[::1]:{port}`）；(c) 只擋 POST。建議 (a)：repo 內沒有任何瀏覽器呼叫端（記憶工作台走 `--ui` 的另一個 router），規則最簡單、沒有比對錯誤的空間；擋下跨來源的 GET 沒有代價。若 TBD-4 顯示下游是瀏覽器端程式，再改為 (b) | 已解決（2026-12-11，使用者核准「51 核准」）：採 (a)，帶 `Origin` 標頭的請求一律 403，含 `null` 與同源，套用到所有方法。TBD-4 顯示下游沒有瀏覽器端程式，不需改用 (b)；Node `fetch` 會不會自己加 `Origin` 由步驟 1 確認 | SCN-001～SCN-003、SCN-008 |
| TBD-2 | Host 檢查（DNS rebinding）。選項：(a) 綁在 loopback 時只接受 `localhost`、`127.0.0.1`、`[::1]` 加上 port；明確以 `--host` 或 `MEMORIA_HOST` 綁到非 loopback 位址時不檢查 Host，在 OPERATIONS 寫明殘餘風險；(b) 一律檢查，另新增設定（例如 `MEMORIA_ALLOWED_HOSTS`）讓容器部署列出服務名稱；(c) 不做 Host 檢查。建議 (a)：容器部署由其他容器以服務名稱連入，Host 是 `memoria:{port}` 這類名稱，一律檢查會擋下 `downstream-http-sidecar`，而 (b) 多一個設定面；(a) 保護預設部署，也不需要新設定。沒有 Host 標頭的請求（HTTP/1.0 用戶端）建議放行，因為瀏覽器一定會送 Host | 已解決（2026-12-11，使用者核准「51 核准」）：採 (a)，綁在 loopback 時只接受 `localhost`、`127.0.0.1`、`[::1]` 加 port；明確綁到非 loopback 位址時不檢查 Host，殘餘風險寫進 OPERATIONS；沒有 Host 標頭的請求放行。接受的代價：非 loopback 部署不防 DNS rebinding。SCN-008 維持目前寫法。2026-12-11 由 TBD-9、TBD-10 修訂：不比對埠號，另接受伺服器實際綁定的位址 | SCN-004、SCN-008；依賴 issue-50 的位址解析 |
| TBD-3 | Content-Type 規則。選項：(a) 不檢查，只靠 Origin 與 Host；(b) 有 body 的 POST 要求 `application/json`（可帶參數），否則 415，沒有 body 的 POST 不要求；(c) 所有 POST 都要求。建議 (b)，但前提是 TBD-4 確認下游送的是 `application/json`：它讓所有跨來源寫入都必須經過 preflight，而伺服器從不回應 CORS，等於 Origin 檢查之外的第二層；repo 內有 body 的呼叫端全部已送 JSON，3 個沒有 body 的測試呼叫不受影響。(c) 會擋下這 3 個呼叫。下游若送其他 Content-Type，改採 (a) | 已解決（2026-12-11，使用者核准「51 核准」）：採 (b)，有 body 的 POST 要求 `application/json`（可帶參數），否則 415；沒有 body 的 POST 不要求。TBD-4 確認下游有 body 的請求送 `application/json`。SCN-006 保留 | SCN-006、SCN-007 |
| TBD-4 | `downstream-http-sidecar` 實際送出的標頭：Content-Type、是否帶 `Origin`、Host 的值（服務名稱或 IP）、是否有瀏覽器端程式直接呼叫 API。本 repo 查不到，需要使用者從下游程式或一次實際請求的擷取提供 | 已解決（2026-12-11，協調者唯讀檢視下游原始碼並向使用者報告，使用者在知情下核准「51 核准」）：呼叫 Memoria 的只有伺服器端程式，沒有瀏覽器端程式直接呼叫 API；有 body 的請求（POST `/v1/remember`、`/v1/recall`、`/v1/recall/{id}/outcome`）以 `node:http` 的 request 送出，標頭只有 `Content-Type: application/json` 與 `Content-Length`，沒有 body 的請求不帶 Content-Type；另有一處以 `fetch` 送無 body 的 GET `/v1/health`；原始碼沒有任何地方設定 `Origin`；連線位址預設是容器服務名稱加 port 3917，Host 是該服務名稱加 `:3917`（SCN-008 的情境）。結論：依 TBD-1～TBD-3 的建議不會擋到它；`fetch` 會不會自己加 `Origin` 由步驟 1 確認 | TBD-1～TBD-3 的選擇；SCN-005、SCN-008 |
| TBD-5 | 被拒時的回應。建議 Origin 與 Host 不符回 403、Content-Type 不符回 415，body 沿用一般模式既有錯誤的 `{ok: false, error}` 格式（與 400、404、413 一致），error 寫出是哪一項檢查不符；不另加 `meta`。選項：改成完整的 MemoriaResult envelope，但既有錯誤都不是這個格式 | 已解決（2026-12-11，使用者核准「51 核准」）：Origin 與 Host 不符回 403、Content-Type 不符回 415，body 沿用 `{ok: false, error}`，error 寫出哪一項檢查不符，不另加 `meta` | SCN-001、SCN-002、SCN-004、SCN-006 |
| TBD-6 | 要不要提供關閉防護的設定（例如給特殊下游用的環境變數）。建議不提供：目前沒有已知需要它的呼叫端（YAGNI），TBD-4 若發現需要再加 | 已解決（2026-12-11，使用者核准「51 核准」）：不提供關閉防護的設定；TBD-4 沒有發現需要它的呼叫端 | 範圍 |
| TBD-7 | 發版層級（本輪不發版）。建議與 issue-50 同一個 major 版本發布：兩者都是破壞性變更，合在一起下游只調整一次；`RELEASE.md`「Release Types」把破壞性的 CLI 與資料行為變更歸為 major，拒絕現在接受的 HTTP 請求屬同類。若 issue-50 先單獨發版，本 issue 自己仍建議 major | 已解決（2026-12-11，使用者核准「51 核准」）：與 issue-50 同一個 major 版本發布；若 issue-50 先單獨發版，本 issue 自己仍發 major。本輪不發版 | 不影響驗收；影響 CHANGELOG 與日後發版 |
| TBD-8 | SCN-001～SCN-009 待核准，等 TBD-1～TBD-5 定案後確認寫法；SCN-006 只在 TBD-3 採 (b) 或 (c) 時保留，SCN-008 依 TBD-2 調整 | 已解決（2026-12-11）：使用者回覆「51 核准」，SCN-001～SCN-009 依目前寫法核准；SCN-006 依 TBD-3 保留，SCN-008 依 TBD-2 維持原寫法 | SCN-001～SCN-009 |
| TBD-9 | review-3a34aa6 的 SHOULD FIX（需決策）：經埠轉發連線、本機埠與伺服器埠不同時（例如 `ssh -L 9000:localhost:3917` 送出 `Host: localhost:9000`）回 403。選項：(A) 維持規則，OPERATIONS 與 CHANGELOG 補一句「埠轉發時本機埠要與伺服器埠相同」；(B) Host 只比對名稱、不比對埠號。reviewer 建議 (A)：不動核准的規則。協調者建議 (B)：DNS rebinding 時瀏覽器送的是攻擊者的網域名稱，比對名稱就擋得住，比對埠號不增加防護；issue-50 之後預設只聽本機，遠端連線正當的方式就是 SSH 通道或 port-forward | 已解決（2026-12-11，使用者回覆「好照建議」，經協調者轉述）：採 (B)，綁在 loopback 時只比對 Host 的名稱，埠號不比對，但埠號的語法仍要正確（只能是數字）。SCN-004 與 SCN-009 依此修訂並重新核准。接受的代價：只有比對埠號才擋得到的情況，是本機另有一個保留 Host 的代理、瀏覽器頁面又就在那個代理的來源上；這種頁面送的 POST 仍帶 `Origin`、會被 TBD-1 的規則擋下，同源的 GET 不再擋 | SCN-004、SCN-009 |
| TBD-10 | review-3a34aa6 的 SHOULD FIX（需決策）：綁在 `127.0.0.1` 以外的 loopback 位址（例如 `--host 127.0.0.2`、`--host ::ffff:127.0.0.1`）時，伺服器啟動時印出的網址本身會被擋。選項：(A) 多接受伺服器實際綁定的位址當 Host；(B) 只在 API 中英文件與 OPERATIONS 寫明限制；(C) 不處理。reviewer 建議 (B)。協調者建議 (A)：伺服器印出一個自己會拒絕的網址等於壞掉，攻擊者也沒辦法讓瀏覽器對他的網頁送出 IP 字面值的 Host | 已解決（2026-12-11，使用者回覆「好照建議」，經協調者轉述）：採 (A)，綁在 loopback 時，Host 的名稱等於實際綁定的位址也放行（IPv6 加方括號）；伺服器印出的網址一定能用。SCN-004 與 SCN-009 依此修訂並重新核准 | SCN-004、SCN-009 |
| TBD-11 | review-3a34aa6 的 NICE TO HAVE：`AGENTS.md` 新段落下方少一個空行，後面兩行渲染後會併進這一段 | 已解決（2026-12-11，顧問依使用者的委派決定，協調者向使用者說明會修，使用者回覆「好照建議」）：補上空行 | 文件 |
| TBD-12 | review-3a34aa6 的 NICE TO HAVE（證據持久力）：`requestFacts` 從監聽 socket 推出要不要檢查 Host 與綁定位址，這段沒有單元測試，只靠 E2E | 已解決（2026-12-11，顧問依使用者的委派決定，協調者向使用者說明會修，使用者回覆「好照建議」）：把「讀綁定位址、決定要不要檢查 Host」抽成純函式並補單元測試 | SCN-004、SCN-008 |
| TBD-13 | review-3a34aa6 的 NICE TO HAVE：長度為 0 的 chunked POST 沒帶 Content-Type 時回 415（`requestHasBody` 看到 `Transfer-Encoding` 就當成有 body） | 已解決（2026-12-11，顧問依使用者的委派決定，協調者向使用者說明，使用者回覆「好照建議」）：不修，沒有已知呼叫端這樣送；文件不另加說明 | SCN-007 |
| TBD-14 | review-365e8d3 的 MUST FIX：綁在 `::ffff:127.0.0.1` 時，`serve` 印出 `http://[::ffff:127.0.0.1]:P`，但 Node `fetch`（SDK `MemoriaClient`、adapter）與瀏覽器依 URL 標準把 Host 寫成 `[::ffff:7f00:1]:P`，步驟 6 只接受 Node 的寫法，所以 SDK 回 403、adapter 靜默帶出空的 additionalContext，違反 TBD-10「印出的網址一定能用」；計畫證據「curl、SDK 照印出的網址送不受影響」不實 | 已解決（2026-12-12，顧問依使用者 2026-12-11 的委派決定修正，經協調者轉述）：綁定位址另外接受 URL 標準改寫後的寫法，Host 名稱本身不做正規化，reviewer 驗過會被擋的寫法照舊被擋；不改核准的規則，不修訂 Gherkin。沒有採用「把 Host 解析成 IP 再比對」，因為那會放寬到所有等價寫法。測試改用呼叫端實際送出的 Host（實作計畫步驟 7） | SCN-004 |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-11 | 建立 issue：來源是 issue-50 TBD-8，使用者定案另開追蹤；驗收劇本與 TBD-1～TBD-8 待確認 |
| 2026-12-11 | 使用者回覆「51 核准」：SCN-001～SCN-009 核准，TBD-1～TBD-8 照建議解決；TBD-4 依協調者檢視 downstream-http-sidecar 原始碼的結果定案 |
| 2026-12-11 | 獨立審查 review-3a34aa6 判 PASS，兩項需決策與三項 NICE TO HAVE 記為 TBD-9～TBD-13；使用者回覆「好照建議」，選擇修正 |
| 2026-12-11 | 規格修訂並重新核准 SCN-004、SCN-009（TBD-9、TBD-10）：綁在 loopback 時 Host 只比對名稱、不比對埠號，另接受實際綁定的位址；舊基線 `2cde384` |
| 2026-12-12 | 增量審查 review-365e8d3 判 RETURN TO execute-task，一項 MUST FIX 記為 TBD-14；顧問依使用者的委派決定修正，不改規則與 Gherkin |
| 2026-12-12 | 增量審查 review-6d0b2f9 判 PASS，沒有任何發現；TBD-1～TBD-14 都已解決，沒有待決定的建議與待觀察項目 |
| 2026-12-12 | main 於 `e7da3c8` 推送後 GitHub CI run 48825356222 success，十個工作全部 success，http-mcp 組含 issue-51 段落 |

---
**建立日期**: 2026-12-11  
**分級**: Medium — 集中在 `server.ts` 的請求入口，加單元測試、一支 E2E 腳本與 HTTP 契約文件；不動 core 與 schema  
**風險**: High — 安全邊界、HTTP 端點契約的破壞性變更；呼叫端與 Chrome 實際送出的標頭已由步驟 1 確認，風險等級不變\
**狀態**: 已完成
