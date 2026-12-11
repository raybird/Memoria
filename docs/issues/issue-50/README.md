# Issue 50 - `memoria serve` 預設只監聽 127.0.0.1，新增 `--host` 與 `MEMORIA_HOST`

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

`memoria serve` 的一般模式（不帶 `--ui`）目前監聽所有網路介面，而 HTTP API 沒有任何認證。同一個區網上的任何人都能讀寫這台機器的記憶。文件卻寫著預設在 `localhost`。

2026-12-11 使用者決定（經協調者轉述）：
- 一般模式的預設綁定位址改為 `127.0.0.1`。
- 新增 `--host` 旗標與 `MEMORIA_HOST` 環境變數，讓容器部署明確指定位址（例如 `0.0.0.0`）。
- 這是破壞性變更，使用者知情並接受：把 Memoria 當獨立 HTTP sidecar 容器、由其他容器透過容器網路連入的部署（代稱 `downstream-http-sidecar`），升級時要加設定才連得上。
- 走完整 issue 流程（文件、驗收條件核准、實作、獨立審查）。本輪交付停在本機分支，不推送、不合併、不發版。

不做：
- 不加認證、CORS、rate limiting；一般 API 的 Origin／Content-Type 檢查是否納入見 TBD-8。
- 不改 `--ui` 模式的 Host／Origin 防護與它固定監聽 `127.0.0.1` 的行為。
- 不改 HTTP 端點、回應 envelope 與 SDK／adapter 的預設 base URL（`http://localhost:3917`）；步驟 1 證明 `localhost` 先解析到 `::1` 時照樣連得上，只解析到 `::1` 的系統列為 OPERATIONS 的已知限制（TBD-5）。
- 不發版；版本層級見 TBD-7。

## 現況

**現行 review**: review-d720e28.md

| 外部狀態 | 查證命令 | 上次結果 | 查證日期 |
|---|---|---|---|
| 推送 main 後 GitHub CI（ubuntu-latest）的結果，看 http-mcp 組（含 test-http-api 的 issue-50 段落）與 npm-install 組（TBD-10） | `gh run list --branch main --workflow CI --limit 1` | run 48811450502（main 於 0c81919）success，十個工作全部 success；http-mcp 組的紀錄有 issue-50 SCN-001、SCN-002、SCN-004～SCN-009 各段與最後的 `[http] ok`，SCN-007 的 `::1` 列實際執行 | 2026-12-11 |

## 調查結果

2026-12-11 實查（`main` 於 `deadc1c`，v2.0.0）：

- **綁定**：`src/server.ts` 的 `startServer()` 在一般模式呼叫 `server.listen(actualPort, ready)`，沒有帶 host。Node 在有 IPv6 的系統上因此監聽 `::`（雙堆疊，同時接受 IPv4），沒有 IPv6 時監聽 `0.0.0.0`。`--ui` 模式是 `server.listen(actualPort, '127.0.0.1', ready)`。
- **實測（協調者，v2.0.0 dist，暫存資料夾）**：`serve --port 28917` 後 `ss -ltnp` 顯示 `*:28917`；以本機區網 IP 打 `/v1/health` 與 `/v1/stats` 都回 HTTP 200。帶 `Origin: https://evil.example`、`Content-Type: text/plain` 的 POST `/v1/recall` 也回 200。
- **沒有任何請求檢查**：一般模式的 `createServer()` 不讀任何請求標頭（`src/server.ts` 沒有 `req.headers`），沒有認證、Origin 或 Content-Type 檢查。
- **文件與實際不符**：`docs/OPERATIONS.md`「HTTP server exposure」寫 `Keep it on localhost (default)`，但預設其實是所有介面。`docs/CLI.md` 與 `.zh-TW.md` 的 Local memory workspace 段落寫一般 `serve`「retains its existing API behavior」，也沒提綁定位址。
- **啟動訊息**：`src/cli/commands/serve.ts` 一律印 `http://localhost:<port>`，不反映實際綁定位址；`--json` 只有 `{ok, step, port}`（UI 模式另有 `url`）。`setup --serve` 的人類可讀輸出寫死 `http://127.0.0.1:<port>`（`src/cli/commands/setup.ts` 的 stepLog），JSON 步驟只有 `port`。`scripts/check-installed-ui.mjs` 解析 `step === 'serve'` 的 `port`，加欄位不影響它。
- **啟動伺服器的三個入口**：`serve`、`setup --serve`（`setup.ts` 直接呼叫 `startServer(port, memoriaHome)`），以及 `service install` 產生的 systemd user unit 與 macOS LaunchAgent（`src/cli/service-manager.ts`，指令是 `serve --port <port> --json`，環境只設 `MEMORIA_HOME` 與 `MEMORIA_PORT`）。`scripts/ui-http-driver.mts` 也直接呼叫 `startServer(0, home)` 驗一般模式的路由。
- **錯誤處理**：`startServer()` 拋出的錯誤由 `src/cli.ts` 的 `run().catch` 印成 `❌ 執行失敗: <message>` 並以 1 結束；`EADDRINUSE` 已改寫成指名 port 的訊息，其他 listen 錯誤（例如 `EADDRNOTAVAIL`、`ENOTFOUND`）原樣拋出。
- **以 `localhost` 連線的呼叫端**：SDK `MemoriaClient` 預設 `http://localhost:3917`（`src/sdk.ts`，以 `fetch` 連線）；`memoria adapter` 預設同一網址；`src/adapter/opencode-adapter.ts` 的註解範例；`docs/API.md`、`docs/INSTALL.md`、`docs/INTEGRATIONS.md`、`docs/OPERATIONS.md` 的 curl 範例；12 支 `scripts/test-*.sh` 以 `http://localhost:<port>` 為位址（`test-smoke`、`test-bootstrap`、`test-http-api`、`test-claude-code-adapter`、`test-codex-adapter`、`test-antigravity-adapter`、`test-utility-shadow`、`test-utility-ranking`、`test-repo-promotion`、`test-vector-recall`、`test-no-clone-install`，以及 `test-adapter-runtime` 的 base URL 字串）。
- **`localhost` 的解析**：維護者機器 `getent ahosts localhost` 只回 `127.0.0.1`（`/etc/hosts` 的 `::1` 只對應 `ip6-localhost`），所以在這台機器上看不出 `localhost` 先解析到 `::1` 時的行為。macOS 的預設 `/etc/hosts` 同時有 `127.0.0.1 localhost` 與 `::1 localhost`。改動前監聽 `::` 雙堆疊，`::1` 與 `127.0.0.1` 都連得上；改成只聽 `127.0.0.1` 後，只走 `::1` 的連線會被拒絕。呼叫端會不會退回 `127.0.0.1`，要實測（步驟 1）。
- **容器**：根目錄 `Dockerfile` 的預設指令是 `verify` 與 `--help`，沒有 `EXPOSE`，也不啟動伺服器；`docs/INSTALL.md`「Container」段落沒有提到 `serve`。
- **CI**：E2E 各組都跑在 `ubuntu-latest`；macOS 只跑 npm-install job（`test-installer-platform`、`test-service-manager`、`test-npm-install`），其中沒有實際以 `localhost` 連線伺服器的步驟。

## 關鍵差異

| 項目 | 變更前 | 變更後 |
|------|--------|--------|
| `serve` 一般模式的監聽位址 | 所有介面（`::` 或 `0.0.0.0`） | `127.0.0.1`；`--host` 或 `MEMORIA_HOST` 可改 |
| `setup --serve` | 同上 | 同 `serve`，讀 `MEMORIA_HOST` |
| `service install` 產生的定義 | `serve --port <port> --json`（所有介面） | 指令不變，因此監聽 `127.0.0.1` |
| `serve --ui` | `127.0.0.1` | 不變；帶 `--host` 時拒絕，忽略 `MEMORIA_HOST` |
| 啟動訊息 | 一律印 `http://localhost:<port>` | 印實際綁定位址；非 loopback 時 stderr 加警告；`--json` 多 `host` 欄位 |
| `downstream-http-sidecar` 這類容器部署 | 不需設定 | 必須設 `MEMORIA_HOST=0.0.0.0`（或 `--host`） |

## 涉及檔案

```text
src/
├── server.ts                  # 可改：startServer 接受 host，預設 127.0.0.1；listen 錯誤改寫成指名位址的訊息
├── cli/commands/serve.ts      # 可改：--host 旗標、優先順序、--ui 互斥、啟動訊息與警告、--json 的 host
├── cli/commands/setup.ts      # 可改：--serve 的 stepLog 帶實際 host（讀 MEMORIA_HOST 的部分在 startServer）
├── cli/service-manager.ts     # 不改（TBD-6 依建議定案時）：unit 與 LaunchAgent 吃新預設
├── ui/router.ts               # 不可觸及：UI 的 Host／Origin 防護不動
├── sdk.ts、adapter/           # 不改（TBD-5 依步驟 1 結果）：預設 base URL 維持 http://localhost:3917
└── core/                      # 不可觸及
tests/
└── serve-host.test.ts         # 新增：位址解析、優先順序、驗證規則的單元測試（檔名由 execute-task 定）
scripts/
├── test-http-api.sh           # 可改：新增綁定位址的端到端段落（SCN-001、SCN-002、SCN-004～SCN-009）
├── service-manager-driver.mts # 可改：補「啟動指令不含 --host」的斷言（SCN-002）
└── ui-http-driver.mts         # 必要時才改：一般模式路由的 startServer 呼叫若因簽章改變需要調整（實作後不需要改）
```

### 文件（依 `docs/agents/project.md` 常青文件對照表）
- `docs/CLI.md`、`docs/CLI.zh-TW.md` - `serve` 列補 `--host`；說明 `MEMORIA_HOST`、優先順序、`--ui` 不接受 `--host`；Local memory workspace 段落「Plain `memoria serve` retains its existing API behavior」改寫成含綁定位址的說法
- `docs/OPERATIONS.md` - 「HTTP server exposure」改成預設 `127.0.0.1`、如何以 `--host`／`MEMORIA_HOST` 開放、開放後沒有認證的風險；更正「(default)」；`localhost` 只解析到 `::1` 的已知限制與替代做法（TBD-5）
- `docs/API.md`、`docs/API.zh-TW.md` - 第 28 行的啟動說明補預設位址與 `MEMORIA_HOST`
- `AGENTS.md` - 「HTTP API (Phase 1)」段的啟動說明補預設位址與 `MEMORIA_HOST`（CLI 命令名不變，「What Not to Change Implicitly」不用改）
- `docs/INSTALL.md` - 「Container」段落補：容器內提供 HTTP 時要設 `MEMORIA_HOST=0.0.0.0`
- `CHANGELOG.md` - `[Unreleased]` 記一筆 Breaking 與 Compatibility and upgrade（容器部署要設 `MEMORIA_HOST`）

查過、不改（步驟 1 證明 `localhost` 先解析到 `::1` 時照樣連得上，TBD-5）：
- `docs/INTEGRATIONS.md`、`.zh-TW.md` - 寫的是 hook 與 SDK 連 `localhost:3917`，不涉及綁定位址
- `docs/API.md` 的 curl 範例、`docs/INSTALL.md` 第 125 行與 244 行、`docs/OPERATIONS.md` 的 curl 範例、`skills/memoria-memory-sync/references/REFERENCE.md` 第 37 行 - 都以 `localhost` 連線
- `README.md`、`README.zh-TW.md` - 只提 `setup --serve --json` 與 `serve --ui`，沒有描述綁定位址
- `Dockerfile` - 預設指令不啟動伺服器（TBD-6）
- `docs/agents/architecture.md` - 只描述 UI router 的 loopback 防護，一般模式的綁定不在其中

## Gherkin 驗收劇本

```gherkin
Feature: memoria serve 預設只讓本機連線，容器部署以 --host 或 MEMORIA_HOST 明確開放

  Background:
    Given 一個已初始化的暫存 MEMORIA_HOME
    And 這台機器有一個非 loopback 的 IPv4 介面位址 LAN_IP

  @SCN-001
  Scenario: 不指定位址時只監聽 127.0.0.1
    Given 環境中沒有 MEMORIA_HOST
    When 執行 memoria serve --port P
    Then 監聽中的 socket 只有 127.0.0.1:P，沒有 *:P、0.0.0.0:P 或 [::]:P
    And GET http://127.0.0.1:P/v1/health 回 200
    And 連 http://LAN_IP:P/v1/health 時連線被拒，沒有任何 HTTP 回應
    And 啟動訊息寫的是 127.0.0.1 與 P，stderr 沒有非 loopback 警告

  @SCN-002
  Scenario: setup --serve 與 service 產生的定義採用同一個預設
    Given 環境中沒有 MEMORIA_HOST
    When 執行 memoria setup --serve --json
    Then 伺服器只監聽 127.0.0.1，連 LAN_IP 被拒
    And memoria service install 產生的 systemd unit 與 LaunchAgent 的啟動指令仍是 serve --port <port> --json，不帶 host

  @SCN-003
  Scenario: 以 localhost 連線的既有呼叫端照常連上
    Given 伺服器以預設位址啟動
    And localhost 同時解析到 ::1 與 127.0.0.1，且 ::1 排在前面
    When curl、SDK 的 MemoriaClient、memoria adapter 都以 http://localhost:P 為位址連線
    Then 三者都取得成功回應
    And CI Parity 清單中以 http://localhost 連線的腳本，不改連線位址照樣通過

  @SCN-004
  Scenario: --host 0.0.0.0 讓其他介面連得上
    When 執行 memoria serve --host 0.0.0.0 --port P
    Then GET http://LAN_IP:P/v1/health 回 200
    And GET http://127.0.0.1:P/v1/health 也回 200

  @SCN-005
  Scenario Outline: 旗標優先於環境變數，環境變數優先於預設值
    Given MEMORIA_HOST 為 <env>
    When 以 <flag> 啟動 memoria serve
    Then 伺服器監聽 <bound>

    Examples:
      | env        | flag              | bound     |
      | 未設定     | 不帶 --host       | 127.0.0.1 |
      | 空字串     | 不帶 --host       | 127.0.0.1 |
      | 0.0.0.0    | 不帶 --host       | 0.0.0.0   |
      | 0.0.0.0    | --host 127.0.0.1  | 127.0.0.1 |
      | 127.0.0.1  | --host 0.0.0.0    | 0.0.0.0   |

  @SCN-006
  Scenario: setup --serve 讀 MEMORIA_HOST
    Given MEMORIA_HOST 為 0.0.0.0
    When 執行 memoria setup --serve --json
    Then GET http://LAN_IP:P/v1/health 回 200

  @SCN-007
  Scenario Outline: 啟動訊息寫出實際位址，開放到非 loopback 位址時警告
    When 以 --host <host> 啟動 memoria serve
    Then 人類可讀的啟動訊息寫出 <host> 與 port
    And --json 的 serve 步驟有 "host": "<host>"，stdout 每一行仍是合法 JSON
    And stderr <warn>警告「這個位址沒有認證，連得到的人都能讀寫記憶」
    And memoria setup --serve 的人類可讀輸出與 JSON 步驟同樣寫出實際位址

    Examples:
      | host      | warn |
      | 127.0.0.1 | 沒有 |
      | ::1       | 沒有 |
      | 0.0.0.0   | 有   |

  @SCN-008
  Scenario Outline: 無效或不存在的位址在監聽前失敗
    When 以 <source> 指定 <value> 啟動 memoria serve
    Then 以結束碼 1 結束
    And stderr 指出 <value>、它的來源 <source> 與原因「<reason>」
    And 沒有任何 port 開始監聽

    Examples:
      | source       | value       | reason                   |
      | --host       | not-an-ip   | 不是 IP 位址             |
      | MEMORIA_HOST | 999.1.1.1   | 不是 IP 位址             |
      | --host       | 192.0.2.1   | 這台機器沒有這個位址     |

  @SCN-009
  Scenario: --ui 模式維持只聽 127.0.0.1
    When 執行 memoria serve --ui --host 0.0.0.0
    Then 以結束碼 1 結束，stderr 說明 --ui 只監聽 127.0.0.1、不接受 --host
    And MEMORIA_HOST 為 0.0.0.0 時執行 memoria serve --ui，仍只監聽 127.0.0.1，Host 與 Origin 防護照舊

  @SCN-010
  Scenario: 文件寫出新預設與容器部署的升級方式
    When 讀 docs/OPERATIONS.md、docs/CLI.md 與 .zh-TW.md、docs/API.md 與 .zh-TW.md、AGENTS.md 的 HTTP API 段、docs/INSTALL.md 的 Container 段落
    Then 都寫明一般模式預設監聽 127.0.0.1、--host 與 MEMORIA_HOST 的用法與優先順序
    And OPERATIONS 不再把所有介面寫成 localhost，並說明開放到非 loopback 位址時沒有認證
    And CHANGELOG.md 的 [Unreleased] 標為 Breaking，寫明以 HTTP 從其他容器或主機連入的部署升級時要設 MEMORIA_HOST=0.0.0.0
    And OPERATIONS 寫明已知限制：localhost 只解析到 ::1 的系統上，SDK、memoria adapter 這類 Node 呼叫端連不上只監聽 127.0.0.1 的伺服器；自行關掉 Node autoSelectFamily 的呼叫端在 localhost 先解析到 ::1 時同樣連不上；替代做法是改用 http://127.0.0.1:3917 網址，或以 --host ::1 啟動
```

## Gherkin 核准紀錄
- **核准 commit**: 79f54ff
- **核准來源**: 2026-12-11 使用者決定（經協調者轉述）：預設綁定改為 `127.0.0.1`、新增 `--host` 與 `MEMORIA_HOST`、接受破壞性變更、走完整 issue 流程
- **核准來源**: 2026-12-11 使用者看過 SCN-001～SCN-010 的摘要與 TBD-1～TBD-8 的建議後回覆「核准都照建議」（經協調者轉述），涵蓋 SCN-001～SCN-010
- **核准來源**: 2026-12-11 依 TBD-5 修訂 SCN-010（增補 `localhost` 只解析到 `::1` 的已知限制一行），協調者問「SCN-010 要不要加上那一行已知限制？」，使用者回覆「可以」（經協調者轉述），重新核准 SCN-010

全部 Scenario 於 2026-12-11 核准

## 重構步驟概要
任務清單在 [implementation-plan.md](./implementation-plan.md#實作步驟)。

## 風險與首要驗證

- **最大風險**：預設改成只聽 `127.0.0.1` 後，以 `http://localhost:<port>` 連線的既有呼叫端（SDK 預設 base URL、`memoria adapter` 與 hooks、文件的 curl 範例、測試腳本）在 `localhost` 先解析到 `::1` 的系統上連不上。改動前監聽 `::` 雙堆疊，這種系統不會出事，所以現有測試與維護者機器（`localhost` 只解析到 `127.0.0.1`）都看不出來；macOS 的預設 hosts 就同時有 `::1 localhost`。
- **風險等級與理由**：High。這個 issue 改的是安全邊界（誰能連到沒有認證的 API），而且是對外行為的破壞性變更，`downstream-http-sidecar` 這類部署升級後會連不上；上述 IPv6 相容性也是核心外部行為中尚未確認的一項，失敗時影響所有本機整合。（2026-12-11 更正：步驟 1 已實測，`localhost` 先解析到 `::1` 時 Node 與 curl 都退回 `127.0.0.1` 連上，只解析到 `::1` 的系統列為已知限制，見 TBD-5；等級維持 High，理由剩安全邊界與對下游部署的破壞性變更。）
- **首要驗證**：主要實作前先做最小技術實驗（實作計畫步驟 1）：在 hosts 改成 `::1` 排在前面的隔離環境（例如 `bwrap` 綁入自訂 `/etc/hosts`），起一個只聽 `127.0.0.1` 的 HTTP 伺服器，分別以 curl、Node `fetch`（SDK 的傳輸方式）與 `memoria adapter` 連 `http://localhost:<port>`；另測 `localhost` 只解析到 `::1` 的情況，並記下結果。
- **選擇理由**：這是相容性探測：問題在「Node `fetch` 與 curl 遇到 `::1` 被拒時會不會退回 `127.0.0.1`」這個外部行為，答案決定 SDK 預設網址與文件要不要改（TBD-5），也就決定範圍；不需要先寫任何產品程式就能回答。回歸測試網在維護者機器與 CI 上抓不到它，因為兩邊的 `localhost` 都不先解析到 `::1`。
- **完成證據**：步驟 1 記下隔離環境中 `getent ahosts localhost` 與 Node `dns.lookup('localhost', {all: true})` 的順序確實是 `::1` 在前（判準本身的對照）；三種呼叫端各自的結果；以及一個能證明探測抓得到失敗的對照組（例如以 `--no-network-family-autoselection` 關掉 Node 的自動選擇後 `fetch` 失敗，或只解析到 `::1` 時失敗）。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | 優先順序與空值。建議：`--host` 旗標優先於 `MEMORIA_HOST`，再來是預設 `127.0.0.1`，與既有 `--port`、`MEMORIA_PORT`、3917 的順序一致；`MEMORIA_HOST` 為空字串時視同未設定（compose 檔常留空值），不報錯 | 已解決：2026-12-11 使用者回覆「核准都照建議」，採本列建議（旗標 → 非空的 `MEMORIA_HOST` → `127.0.0.1`；空字串視同未設定） | SCN-005 |
| TBD-2 | `--ui` 與 `--host` 同時給時怎麼處理。選項：拒絕、忽略、允許。建議：明確給 `--host` 時拒絕並以 1 結束（UI router 寫死 Host 必須是 `127.0.0.1:port`，允許其他位址會讓 UI 整個回 403）；`MEMORIA_HOST` 對 `--ui` 不生效，UI 照舊只聽 `127.0.0.1`，免得容器環境的設定讓 `serve --ui` 無法啟動 | 已解決：2026-12-11 使用者回覆「核准都照建議」，採本列建議（`--ui` 帶 `--host` 拒絕並以 1 結束；`--ui` 忽略 `MEMORIA_HOST`） | SCN-009 |
| TBD-3 | 啟動輸出。建議三項都做：人類可讀訊息改印實際綁定位址（預設時是 `http://127.0.0.1:{port}`，不再印 `localhost`）；位址不是 loopback（`127.0.0.0/8` 與 `::1` 以外，包含 `0.0.0.0`、`::`）時在 stderr 印一行警告，`--json` 模式也印在 stderr，stdout 只放 JSON；`serve --json` 與 `setup --serve --json` 的 serve 步驟加 `host` 欄位（只增欄位，`check-installed-ui.mjs` 只讀 `port`，不受影響） | 已解決：2026-12-11 使用者回覆「核准都照建議」，採本列建議（三項都做） | SCN-007 |
| TBD-4 | 接受哪些位址與錯誤處理。建議：只接受 IP 字面值（`node:net` 的 `isIP` 不為 0），主機名稱（含 `localhost`）一律拒絕，避免 DNS 解析結果決定監聽位址；不合法時在監聽前以 1 結束，訊息指出值與來源；位址不在本機（`EADDRNOTAVAIL`）時改寫成指名位址的訊息，同樣以 1 結束，與既有 `EADDRINUSE` 的處理一致 | 已解決：2026-12-11 使用者回覆「核准都照建議」，採本列建議（只接受 IP 字面值；`EADDRNOTAVAIL` 改寫成指名位址的訊息） | SCN-008 |
| TBD-5 | `localhost` 先解析到 `::1` 時既有呼叫端連不連得上，等步驟 1 的實測。若 curl 或 Node `fetch` 有任一連不上，要擇一處理：SDK 與 adapter 的預設 base URL、文件範例改成 `http://127.0.0.1:3917`；或預設同時監聽 `127.0.0.1` 與 `::1`。建議等實測結果再決定，兩者都會擴大範圍、需要另行核准。`localhost` 只解析到 `::1` 的系統必然連不上 `127.0.0.1`，建議只在 OPERATIONS 記為已知限制並寫出改用 `--host ::1` 或 `127.0.0.1` 網址的做法 | 不影響本次交付：2026-12-11 使用者對 SCN-010 增補回覆「可以」，採本列建議。依據是步驟 1 的證據（見 [implementation-plan.md 步驟 1](./implementation-plan.md#實作步驟)）：`::1` 排在前面時，curl、Node `fetch`、`memoria adapter` 在 Node 22.16.0 與 22.20.0 都退回 `127.0.0.1` 連上；以 `--no-network-family-autoselection` 關掉自動選擇的失敗對照組以 `ECONNREFUSED ::1` 失敗；只有 `::1` 時 Node 呼叫端失敗。協調者在 Node 22.20.0 以自己的腳本獨立重現了 (a) 預設成功、(a) 關閉自動選擇失敗、(b) 失敗三格。結論：SDK 與 adapter 的預設 base URL 與文件範例維持 `http://localhost:3917`，不擴大範圍；只解析到 `::1` 的系統與自行關掉 `autoSelectFamily` 的呼叫端列為已知限制，寫入 OPERATIONS（SCN-010 增補）。未實測：macOS 實機、Node 24、codex 與 antigravity adapter（與 claude-code adapter 共用 SDK 的 `fetch`）。追蹤：無，已知限制與替代做法由 OPERATIONS 承載，使用者遇到時照替代做法即可，不需要程式變更 | SCN-003；可能新增範圍 |
| TBD-6 | 其他啟動入口。建議：`service install` 產生的 unit 與 LaunchAgent 維持不帶 host，吃新預設（背景服務給本機 agent 用，loopback 正是要的行為），也不替 `service install` 加 `--host`；`setup --serve` 透過 `startServer` 讀 `MEMORIA_HOST`，不另加 `setup --host`（`setup` 雖有 `--port`，但需要開放位址的容器部署本來就以環境變數設定）；`Dockerfile` 不加 `ENV MEMORIA_HOST`，因為它的預設指令不啟動伺服器，改在 INSTALL 的 Container 段落說明 | 已解決：2026-12-11 使用者回覆「核准都照建議」，採本列建議（`service install`、`Dockerfile` 不改，不加 `setup --host`，`setup --serve` 經 `startServer` 讀 `MEMORIA_HOST`） | SCN-002、SCN-006、SCN-010 |
| TBD-7 | 發版層級（本輪不發版）。建議 major：`RELEASE.md`「Release Types」把破壞性的 CLI 行為變更歸為 major，而這次改的是 `serve` 的預設網路行為，`downstream-http-sidecar` 這類部署不改設定就會連不上。反方理由：舊行為與文件寫的「localhost (default)」不符，可以視為修正；過去也有把破壞性的 SDK 變更放在 minor 的例子（1.13.0 移除 `GeminiAdapter`）。發版時另需事先通知使用 `downstream-http-sidecar` 部署形態的下游 | 已解決：2026-12-11 使用者回覆「核准都照建議」，發版層級定為 major；本輪不發版，`CHANGELOG.md` 的 `[Unreleased]` 照 Breaking 寫 | 不影響本輪驗收；影響 CHANGELOG 的寫法與日後發版 |
| TBD-8 | 一般 API 的 Origin／Content-Type 檢查：改成只聽 loopback 後，本機瀏覽器開的任何網頁仍可對它送跨來源寫入（例如 `Content-Type: text/plain` 的 POST `/v1/remember`，不觸發 CORS preflight）。建議另開 issue 追蹤，不納入本 issue：它會改變 HTTP 端點契約（拒絕某些現在接受的請求），需要盤點 SDK、adapter 與 `downstream-http-sidecar` 送出的標頭，風險與驗證方式都與綁定位址不同；本 issue 先把網路面縮到本機 | 不影響本次交付：2026-12-11 使用者決定另開 issue 追蹤、不納入本 issue。追蹤：issue-51（`docs/issues/issue-51/`，本機分支 `issue-51-serve-cross-origin-guard` 的提交 `1b04e74`，驗收劇本待核准，尚未合併、未推送），它的概述以文字回連本項；issue-51 合併後可改成相對連結 | 範圍；若納入則新增 Scenario 與 HTTP 契約文件更新 |
| TBD-9 | SCN-001～SCN-010 待核准，等 TBD-1～TBD-6 定案後確認寫法；TBD-5 若改變範圍，相關 Scenario 依結果修訂 | 已解決：2026-12-11 使用者回覆「核准都照建議」，SCN-001～SCN-010 照目前寫法核准 | SCN-001～SCN-010 |
| TBD-10 | review-d720e28 的 SHOULD FIX（需決策）：計畫步驟 4 寫「推上分支跑 CI 留到推送時補，並在 README 揭露」，README 沒有揭露。SCN-001 的區網 IPv4 位址段落與 SCN-007 的 `::1` 列依賴 runner 有非 loopback 的 IPv4、IPv6 loopback 與 `ss`，只在本機 Linux 跑過，沒有在 GitHub CI（ubuntu-latest）跑過 | 不影響本次交付：2026-12-11 協調者問「issue-50 的『CI 尚未驗證』怎麼記？建議在 README 待確認事項補一列，推送時看 CI 結果」，使用者回覆「照建議合併後推送」，採審查的選項 A。理由：整段在本機 Linux 跑綠，reviewer 也在改動前的程式上獨立重現紅燈，CI 只是換一台 Linux。追蹤：無後續 issue；推送 main 後看 CI 的 http-mcp 組與 npm-install 組，查證命令與結果記在 `## 現況` 的外部狀態列，由協調者回填。2026-12-11 回填：CI run 48811450502 全部通過，http-mcp 組在 ubuntu-latest 實際跑過 SCN-001 的區網位址段落與 SCN-007 的 `::1` 列 | SCN-001、SCN-007 缺 CI 上的證據 |
| TBD-11 | review-d720e28 的 NICE TO HAVE：implementation-plan 檢查清單第一項仍未打勾、內文寫「TBD-8 待另開 issue」；測試策略表寫 SCN-009 在 `scripts/test-ui-http.sh` 補端到端，實際放在 `test-http-api.sh` | 不影響本次交付：2026-12-11 協調者轉述：顧問依使用者 2026-12-11 的委派決定，本次不修。追蹤：無。implementation-plan 是審查後的凍結內容，改了要重審；現況已由 README 的 TBD-8 與計畫步驟 3 證據段（說明 SCN-009 改放的原因）正確記錄，過時的只是勾選與策略表的文字 | 無 |
| TBD-12 | review-d720e28 的 NICE TO HAVE：OPERATIONS 寫只監聽 127.0.0.1 後其他機器與容器連不進來，但沒提本機瀏覽器開的網頁仍可跨來源寫入、以 DNS rebinding 讀回應 | 不影響本次交付：2026-12-11 協調者轉述：顧問依使用者 2026-12-11 的委派決定，本次不修。追蹤：issue-51（分支 `issue-51-serve-cross-origin-guard`），它的涉及檔案已列 OPERATIONS「HTTP server exposure」補瀏覽器跨來源與 DNS rebinding 的防護與殘餘風險，概述回連本 issue 的 TBD-8 | 無 |
| TBD-13 | review-d720e28 的 NICE TO HAVE：`setup --serve` 遇到不合法的 `MEMORIA_HOST` 時，要等前面的步驟跑完才在 serve 步驟以結束碼 1 結束，`--json` 沒有 serve 失敗的那一行 | 不影響本次交付：2026-12-11 協調者轉述：顧問依使用者 2026-12-11 的委派決定，本次不修。追蹤：無。這與既有 `EADDRINUSE` 的處理方式一致，結束碼 1 與指出值和來源的 stderr 訊息都在；SCN-008 只規範 `serve` | 無 |
| TBD-14 | review-d720e28 的 NICE TO HAVE：`serveUrl` 對帶 zone id 的 IPv6 位址（例如 `fe80::1%lo`）印出的網址沒有把百分號跳脫成 `%25` | 不影響本次交付：2026-12-11 協調者轉述：顧問依使用者 2026-12-11 的委派決定，本次不修。追蹤：無。只影響啟動訊息的顯示，實際監聽不受影響；issue-51 修改同一個檔案時可順手評估，但不列入它的範圍 | 無 |
| TBD-15 | review-d720e28 的 NICE TO HAVE（證據持久力）：單元測試沒有 IPv4 對應寫法（`::ffff:127.0.0.1`）與展開寫法（`0:0:0:0:0:0:0:1`）的 loopback 案例，實作者只以 `node -e` 手動確認 | 不影響本次交付：2026-12-11 協調者轉述：顧問依使用者 2026-12-11 的委派決定，本次不修。追蹤：無。實作者已揭露，reviewer 重測這些寫法判定正確，現行實作用 `net.BlockList` 判斷；issue-51 修改同一個檔案時可順手評估，但不列入它的範圍 | 無 |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-11 | 建立 issue：協調者實測 `serve` 監聽所有介面、區網可連；使用者決定預設改 `127.0.0.1` 並新增 `--host`、`MEMORIA_HOST`，接受破壞性變更；驗收劇本與 TBD-1～TBD-9 待確認 |
| 2026-12-11 | 使用者回覆「核准都照建議」：SCN-001～SCN-010 核准；TBD-1～TBD-4、TBD-6、TBD-7（major）、TBD-9 解決；TBD-8 決定另開 issue（尚未建立）；TBD-5 待使用者確認結論與 SCN-010 的增補 |
| 2026-12-11 | 依 TBD-5 修訂 SCN-010，增補 `localhost` 只解析到 `::1` 的已知限制一行；使用者回覆「可以」，重新核准 SCN-010，TBD-5 改為不影響本次交付。舊核准基線 70e8ac3 |
| 2026-12-11 | 顧問依使用者 2026-12-11 的委派決定（使用者已定案「另開 issue」，建立與回填屬於執行）：TBD-8 回填 issue-51（分支 issue-51-serve-cross-origin-guard，提交 1b04e74），改為不影響本次交付；metadata 的風險理由更正為步驟 1 已實測，等級維持 High |
| 2026-12-11 | 完整範圍獨立審查 review-d720e28.md：PASS，SHOULD FIX 一項（需決策）、NICE TO HAVE 五項 |
| 2026-12-11 | 協調者問「issue-50 的『CI 尚未驗證』怎麼記？建議在 README 待確認事項補一列，推送時看 CI 結果」與「要不要合併並推送？建議順序 zod、issue-50、dependabot.yml，各自 rebase 後快轉進 main」，使用者回覆「照建議合併後推送」：SHOULD FIX 採選項 A 記為 TBD-10，同意合併並推送；NICE TO HAVE 五項由顧問依使用者 2026-12-11 的委派決定本次不修（TBD-11～TBD-15）；狀態改為已完成 |
| 2026-12-11 | 推送 main 後 GitHub CI run 48811450502（main 於 0c81919）十個工作全部通過，回填 TBD-10 的去向與 `## 現況` |

---
**建立日期**: 2026-12-11  
**分級**: Medium — `server.ts`、`serve`、`setup` 三個檔案加測試與文件，邏輯直觀，不動 core 與 schema  
**風險**: High — 安全邊界、對下游部署的破壞性變更；`localhost` 先解析到 `::1` 的相容性已於步驟 1 實測，只解析到 `::1` 的系統為已知限制\
**狀態**: 已完成
