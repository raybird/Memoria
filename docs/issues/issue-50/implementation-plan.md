# Issue 50 實作計畫：`memoria serve` 預設只監聽 127.0.0.1，新增 `--host` 與 `MEMORIA_HOST`

## 前置分析與設計方案

### 1. 現況摘要（2026-12-11 實查）

細節見 [README.md](./README.md#調查結果)。與設計直接相關的三點：

- 伺服器只有一個建立點 `startServer(port?, memoriaHomeOverride?, options: { ui?: boolean })`（`src/server.ts`），由 `serve`、`setup --serve` 與 `scripts/ui-http-driver.mts` 呼叫。port 的決定方式是「參數，否則 `MEMORIA_PORT`，否則 3917」，在 `startServer` 內完成，所以 `setup --serve` 不必自己讀環境變數。
- 一般模式 `listen(port)` 不帶 host；UI 模式 `listen(port, '127.0.0.1')`，而且 `src/ui/router.ts` 要求 `req.socket.localAddress === '127.0.0.1'` 與 `Host === 127.0.0.1:<port>`，UI 換位址會整個回 403。
- `startServer` 拋出的錯誤經 `src/cli.ts` 印成 `❌ 執行失敗: <message>`、以 1 結束。

### 2. 設計方案（TBD-1～TBD-4、TBD-6 於 2026-12-11 照建議定案）

- **位址解析**：新增一個純函式，輸入 `--host` 的值、`MEMORIA_HOST` 的值與是否為 UI 模式，回傳 `{ host, source }`（`source` 為 `flag`／`env`／`default`），不合法時拋出指名值與來源的錯誤：
  - 一般模式：旗標 → 非空的 `MEMORIA_HOST` → `127.0.0.1`（TBD-1）。
  - 值必須是 IP 字面值（`node:net` 的 `isIP` 不為 0），否則拒絕（TBD-4）。
  - UI 模式：給了旗標就拒絕；忽略 `MEMORIA_HOST`，固定 `127.0.0.1`（TBD-2）。
  - 另一個純函式判斷是否為 loopback：`127.0.0.0/8` 與 `::1`（TBD-3 的警告條件）。
  - 放在 `src/server.ts` 或其旁的小模組，由 execute-task 依 GitNexus impact 結果決定；不進 `src/core/`。
- **`startServer`**：`options` 加 `host?: string`（來自旗標）。位址在 `startServer` 內解析，讓 `setup --serve` 自動吃 `MEMORIA_HOST`，與 port 的做法一致。`listen(port, host)`；`EADDRNOTAVAIL` 改寫成指名位址的訊息（與既有 `EADDRINUSE` 同一處）。回傳值加 `host`。
- **`serve` 命令**：加 `--host <addr>`；啟動訊息改印實際位址（IPv6 位址以方括號包住）；非 loopback 時在 stderr 印警告，`--json` 模式也印在 stderr；`--json` 的 serve 行加 `host`（TBD-3）。
- **`setup --serve`**：stepLog 的 serve 步驟帶 `host`，人類可讀輸出改用實際位址，不再寫死 `127.0.0.1`。不加 `setup --host`（TBD-6）。
- **不改**：`src/cli/service-manager.ts`（unit 與 LaunchAgent 不帶 host，吃新預設，TBD-6）、`src/ui/router.ts`、`src/sdk.ts` 與 adapter 的預設 base URL（TBD-5 依步驟 1 結果）、`Dockerfile`。

### 3. 使用方式對照

| 情境 | 變更前 | 變更後 |
|------|--------|--------|
| 本機 agent、hooks、SDK | `memoria serve`（實際監聽所有介面） | 指令不變，只監聽 `127.0.0.1` |
| 容器 sidecar（`downstream-http-sidecar`） | `memoria serve --port 3917` | `MEMORIA_HOST=0.0.0.0 memoria serve --port 3917`，或 `memoria serve --host 0.0.0.0 --port 3917` |
| 背景服務 | `memoria service install` | 不變，服務只監聽 `127.0.0.1` |
| 本機記憶工作台 | `memoria serve --ui` | 不變；`--ui --host …` 會被拒絕 |

## 風險與首要驗證

引用 [README.md](./README.md#風險與首要驗證)：風險 High，最大風險是 `localhost` 先解析到 `::1` 時，以 `http://localhost` 連線的既有呼叫端連不上；首要驗證是步驟 1 的相容性探測，排在所有實作之前。

## 實作步驟

> SCN-001～SCN-010 於 2026-12-11 核准（見 [README.md](./README.md#gherkin-核准紀錄)），同日依 TBD-5 增補 SCN-010 的已知限制一行並重新核准。TBD-1～TBD-7 已定案；TBD-8 決定另開 issue，不在本 issue 範圍。

1. ✅ **步驟 1：`localhost` 相容性探測（首要驗證）**（支援 SCN-003；定案 TBD-5）
   - 相依：無。
   - 產出：探測腳本放 `docs/issues/issue-50/probe/`；本步驟的證據段。
   - 內容：
     - 以 `bwrap` 綁入自訂 `/etc/hosts` 建兩種隔離環境：(a) `::1 localhost` 排在 `127.0.0.1 localhost` 前面；(b) 只有 `::1 localhost`。
     - 在隔離環境內起只監聽 `127.0.0.1` 的 HTTP 伺服器，分別用 curl、Node `fetch`（SDK 的傳輸方式）、`memoria adapter`（以 `MEMORIA_SERVER_URL=http://localhost:{port}` 指向它）連 `http://localhost:{port}`。Node 至少跑 `engines` 下限 22.16.0 與目前的 22.20.0。
     - 對照組：同樣的環境改成監聽 `::`（改動前的行為），三者都應連上。
   - 完成判準：
     - 判準本身的對照：每個環境先記下 `getent ahosts localhost` 與 `node -e "require('dns').lookup('localhost',{all:true},…)"` 的輸出，確認 (a) 是 `::1` 在前、(b) 只有 `::1`。順序不符時探測結果不算數。
     - 失敗差異：以 `node --no-network-family-autoselection` 在 (a) 執行同一個 `fetch`，記下它是否失敗；它失敗就證明探測抓得到「只試 `::1`」的失敗。
     - 結果表：環境 × 呼叫端 × Node 版本的成功／失敗與錯誤碼。
     - 依結果更新 TBD-5：(a) 全部成功就改為 `不影響本次交付`；有任一失敗就停下，把選項與證據交給使用者決定，範圍改變的部分重新核准。
     - 限制照實記下：macOS 無法在本機與 CI 實測。
   - 完成證據（2026-12-11，協調者指示在驗收劇本核准前執行；只有探測，沒有改產品程式）：
     - **做法**：[probe/run-probe.sh](./probe/run-probe.sh)。
       - 隔離：`bwrap --dev-bind / / --ro-bind {自訂 hosts} /etc/hosts`，只影響 bwrap 裡的行程，沒有改這台機器的 `/etc/hosts` 或系統設定。bwrap 沒有另開網路 namespace，bwrap 外起的伺服器在裡面連得到。
       - 伺服器：[probe/probe-server.mjs](./probe/probe-server.mjs) 起最小的 `node:http` 伺服器，回應 `{local, remote}`，看得出實際走 IPv4 還是 IPv6。`v4` 模式只聽 `127.0.0.1`（改動後）；`dual` 模式聽 `::`（Node 預設 `ipv6Only=false`，等於改動前 `listen(port)` 的雙堆疊，作為對照組）。
       - curl 與 fetch 連這個最小伺服器。fetch 用 [probe/client-fetch.mjs](./probe/client-fetch.mjs)，就是 SDK `MemoriaClient` 用的 Node 內建 `fetch`。
       - adapter 這一格：探測腳本以現行程式（`main` 於 `deadc1c` 的 `dist/cli.mjs`）啟動 `memoria serve`，暫存 `MEMORIA_HOME`、只從 `127.0.0.1` 存取，並寫入一則種子決策。另起一個 `node:net` 轉發器，只在該模式的位址監聽，把連線原封轉給那個 serve。接著在 bwrap 裡執行 `memoria adapter claude-code --server http://localhost:{轉發器 port}` 送 `UserPromptSubmit`。所以實際走的是「adapter → SDK `MemoriaClient` → `fetch` → localhost 解析 → 只聽該位址的轉發器 → 現行 serve」。
       - adapter 是 fail-open，連不上時也以 0 結束，所以判定成功的依據是輸出的 `additionalContext` 帶出種子決策。
       - 所有 memoria 指令都清掉 `LIBSQL_URL`、`MEMORIA_EMBED_PROVIDER`、`MEMORIA_VECTOR_TIMEOUT_MS`、`MEMORIA_HOME` 後，再設暫存的 `MEMORIA_HOME` 與 `MEMORIA_ADAPTER_STATE_DIR`。
     - **Node 版本**：22.20.0 是本機的 node。22.16.0 是官方 tarball `node-v22.16.0-linux-x64.tar.xz`，以 `SHASUMS256.txt` 驗過雜湊，解在 session 暫存區，沒有改全域環境。curl 是 8.18.0。
     - **判準本身的對照**（解析順序，兩個 Node 版本結果相同）：
       - 環境 (a)：hosts 為 `::1 localhost`、`127.0.0.1 localhost`。`getent ahosts localhost` 依序回 `::1`、`127.0.0.1`；`dns.lookup('localhost', {all: true})` 回 `["::1","127.0.0.1"]`，預設 lookup 回 `::1`。`defaultResultOrder` 是 `verbatim`，`net.getDefaultAutoSelectFamily()` 是 `true`。
       - 環境 (b)：hosts 只有 `::1 localhost`。`getent` 只回 `::1`；`dns.lookup` all 回 `["::1"]`。
       - 兩個環境都符合設計，探測結果有效。
     - **結果表**（成功時列出伺服器看到的對端位址；失敗時列出錯誤碼與位址）：

       | 環境 | 伺服器 | curl | fetch 22.16.0 | fetch 22.20.0 | adapter 22.16.0 | adapter 22.20.0 |
       | --- | --- | --- | --- | --- | --- | --- |
       | (a) `::1` 在前 | v4（只聽 127.0.0.1） | 成功，127.0.0.1（先試 `[::1]` 再試 `127.0.0.1`） | 成功，127.0.0.1 | 成功，127.0.0.1 | 成功 | 成功 |
       | (b) 只有 `::1` | v4 | 成功，127.0.0.1（同上） | 失敗 `ECONNREFUSED ::1` | 失敗 `ECONNREFUSED ::1` | 失敗（輸出沒有 `additionalContext`） | 失敗（同左） |
       | (a) | dual（對照組，聽 `::`） | 成功，`::1` | 成功，`::1` | 成功，`::1` | 成功 | 成功 |
       | (b) | dual（對照組） | 成功，`::1` | 成功，`::1` | 成功，`::1` | 成功 | 成功 |

     - **失敗對照組**（加 `--no-network-family-autoselection`，只試第一個位址）：
       - (a) v4：fetch 在 22.16.0 與 22.20.0 都失敗，`TypeError`，`cause.code` 為 `ECONNREFUSED`，位址 `::1`；adapter 兩版都失敗，輸出只有 `{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit"}}`。
       - (a)、(b) dual：都成功。
       - 所以同一個環境、同一個伺服器，探測能分辨「會退回 127.0.0.1」與「只試 `::1`」。(a) v4 的成功不是判準失效造成的綠燈。
     - **轉發器紀錄**：
       - v4 轉發器只收到 2 個連線，來自 `127.0.0.1`，就是 (a) 的兩個 adapter。(a) 失敗對照組與 (b) 的 adapter 連線都沒到達轉發器。
       - dual 轉發器收到 8 個連線，全部來自 `::1`。
     - **重現性**：完整跑了 3 輪，三輪的結果欄完全相同。
       - 第 1、2 輪結束時，背景的 `memoria serve` 沒被關掉：它經 shell 函式背景化，`$!` 是子 shell 的 PID。兩個殘留行程已依 PID 個別關掉。
       - 腳本改成直接以 `env` 啟動，第 3 輪結束後沒有殘留行程。
     - **觀察**：
       - Node 22.16.0 起，`fetch` 遇到 `::1` 被拒會退回 `127.0.0.1`。這是預設開啟的 `autoSelectFamily` 造成的；關掉它就只試第一個位址。
       - curl 在 (b) 也成功，而且先試 `[::1]` 再試 `127.0.0.1`，可是 hosts 裡沒有 `127.0.0.1 localhost`。依 curl 的行為，`localhost` 由 curl 自己解析成兩個 loopback 位址，不讀 hosts。所以 curl 不能代表 Node 呼叫端的情況。
       - (b) 的失敗是必然的：hosts 只把 `localhost` 對應到 `::1` 時，Node 沒有可以退回的 IPv4 位址。
     - **限制**：
       - macOS 沒有實測。它的預設 hosts 同時有兩個 `localhost`，相當於 (a)，但沒有在 macOS 上取得證據。
       - 只測了 Linux glibc 經 `/etc/hosts` 解析的路徑；沒有測 systemd-resolved 或 DNS 回應 `localhost` 的情況。
       - 只測了 Node 22，沒有測 Node 24。
       - 呼叫端只測 claude-code adapter；codex、antigravity adapter 共用同一個 SDK 傳輸方式，沒有逐一測。
       - 停用 `autoSelectFamily` 的使用者（`--no-network-family-autoselection` 或程式內 `net.setDefaultAutoSelectFamily(false)`）在 (a) 環境會連不上。
     - **TBD-5 的結論**：2026-12-11 定案為不影響本次交付（見 README TBD-5）：預設 base URL 不改；只解析到 `::1` 的系統列為 OPERATIONS 的已知限制（SCN-010 增補）。協調者在 Node 22.20.0 獨立重現了 (a) 預設成功、(a) 關閉自動選擇失敗、(b) 失敗三格。
2. ✅ **步驟 2：位址解析與驗證的純函式**（SCN-005、SCN-008 的格式檢查、SCN-009 的旗標拒絕；TBD-1、TBD-2、TBD-4 定案後）
   - 相依：SCN-005、SCN-008、SCN-009 核准。
   - 產出：解析與 loopback 判斷函式；`tests/` 下的 `node:test` 單元測試。
   - 完成判準：
     - 先跑 `gitnexus_impact` 於 `startServer`，回報影響範圍。
     - 紅燈：單元測試在函式不存在或未實作時因目標行為失敗（不是 import 錯誤），再最小實作到綠燈。
     - 測試涵蓋 SCN-005 的五列、SCN-008 的 `not-an-ip` 與 `999.1.1.1`（訊息含值與來源）、主機名稱 `localhost` 被拒、UI 模式帶旗標被拒且忽略 `MEMORIA_HOST`、loopback 判斷（`127.0.0.1`、`127.5.5.5`、`::1` 是；`0.0.0.0`、`::`、`192.0.2.1` 不是）。期望值是寫死的字面值，不以同一套邏輯重算。
     - `pnpm run check`、`pnpm run test:unit` 通過。
   - 完成證據（2026-12-11，工作區基於 `79f54ff`）：
     - **GitNexus impact**（索引 `Memoria`，主工作區於 `deadc1c`）：`startServer` upstream 風險 LOW，直接呼叫者 3 個：`registerSetupCommand`（`src/cli/commands/setup.ts`）、`registerServeCommand`（`src/cli/commands/serve.ts`）、`scripts/ui-http-driver.mts`；間接 `run`（`src/cli.ts`）。`registerServeCommand`、`registerSetupCommand` upstream 都是 LOW，只有 `run` 一個呼叫者。
     - **位置**：`src/server.ts` 新增 `resolveServeHost`、`isLoopbackHost`、`serveUrl`（`startServer` 在步驟 3 接線，本步驟不改它）。不另開模組，維持 README 涉及檔案的範圍。測試在 [tests/serve-host.test.ts](../../../tests/serve-host.test.ts)，13 個案例，期望值都是 Scenario 原文的字面值。
     - **紅燈**：先放三個保留改動前行為的空殼（`resolveServeHost` 回 `{host:'', source:'default'}`、`isLoopbackHost` 回 `false`、`serveUrl` 回 `http://localhost:{port}`），讓測試能載入、失敗原因落在行為上。`env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME node --import tsx --test tests/serve-host.test.ts` 結束碼 1，`tests 13 / pass 1 / fail 12`：SCN-005 五個案例是 `Expected values to be strictly deep-equal`（拿到空字串位址），SCN-008 三個與 SCN-009 的 `--host` 拒絕是 `Missing expected exception.`，SCN-009 忽略 `MEMORIA_HOST`、loopback 為真、`serveUrl` 都是值不符。唯一通過的是「非 loopback 回 false」，空殼恰好也回 false。
     - **綠燈**：實作後同一命令結束碼 0，`tests 13 / pass 13`。
     - **重構**：把三段式條件與來源標籤表收成 `hostSourceLabel`，同一命令仍 `tests 13 / pass 13`；`pnpm run check` 結束碼 0；`pnpm run test:unit`（加同樣的 `env -u` 前綴）結束碼 0，`tests 46 / pass 46`。
     - **補充**：IPv4 對應的 IPv6 寫法（`::ffff:127.0.0.1`）與展開寫法（`0:0:0:0:0:0:0:1`）由 `net.BlockList` 判為 loopback，這兩個寫法沒有寫進單元測試，只以 `node -e` 手動確認。
3. ✅ **步驟 3：`startServer`、`serve`、`setup --serve` 接線與端到端測試**（SCN-001、SCN-002、SCN-004、SCN-006、SCN-007、SCN-008 的不存在位址、SCN-009）
   - 相依：步驟 2；這些 Scenario 核准；TBD-3、TBD-6 定案。
   - 產出：`src/server.ts`、`src/cli/commands/serve.ts`、`src/cli/commands/setup.ts`；`scripts/test-http-api.sh` 新增綁定位址段落；`scripts/service-manager-driver.mts` 補一條「啟動指令不含 `--host`」的斷言（SCN-002，characterization，預期一開始就綠）。
   - 完成判準：
     - 外迴圈紅燈：新段落先在改動前的程式上跑，SCN-001 因 `LAN_IP` 連得上而失敗、`--host` 因旗標不存在而失敗（記下實際訊息）。
     - `LAN_IP` 以 `os.networkInterfaces()` 取第一個非內部 IPv4；找不到時段落以非 0 結束並說明，不靜默略過。監聽位址以 `ss -ltnH` 檢查（E2E 只跑在 Ubuntu）。
     - SCN-007 斷言 stdout 每行可被 `JSON.parse`、警告只在 stderr；SCN-008 斷言結束碼 1、訊息含值與來源，且該 port 沒有被監聽。
     - SCN-009 的 UI 部分沿用 `scripts/test-ui-http.sh`，另加 `--ui --host 0.0.0.0` 被拒與 `MEMORIA_HOST=0.0.0.0` 下 UI 仍只聽 `127.0.0.1`。
     - mutation：把預設值改回不帶 host，SCN-001 段落必須失敗。
     - `scripts/ui-http-driver.mts` 的一般模式路由檢查照樣通過。
   - 完成證據（2026-12-11，工作區基於 `a01decb`；E2E 都以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME` 執行，跑前 `pnpm run build`，因為 `./cli` 優先用 `dist/cli.mjs`）：
     - **實作**：`startServer` 的 `options` 加 `host`，在函式內以 `resolveServeHost` 解析（旗標、`MEMORIA_HOST`、`--ui`），一律 `listen(port, host)`；`EADDRNOTAVAIL` 改寫成指名來源與位址的訊息；回傳值加 `host`（取自 `server.address()`）。`serve` 加 `--host <addr>`、啟動訊息改用 `serveUrl`、`--json` 加 `host`。`setup --serve` 的 JSON 步驟加 `host`，人類可讀輸出改用實際位址（`stepLog` 加只影響人類可讀輸出的第 4 個參數，原本寫死 `http://127.0.0.1` 的那一支條件移除，只有 serve 步驟用到它）。非 loopback 警告由 `nonLoopbackWarning` 產生，`serve` 與 `setup --serve` 都印在 stderr。
     - **端到端段落**：[scripts/test-http-api.sh](../../../scripts/test-http-api.sh) 末尾的「issue-50 綁定位址」段落，逐條標 SCN 編號。每個啟動的伺服器都以 `ss -ltnpH` 確認監聽行程就是 `$!`，再以該 PID 關掉；`cleanup` 也逐一關掉這些 PID。`LAN_IP` 取不到或沒有 `ss` 時以非 0 結束。這台機器的 `LAN_IP` 是 `wlo1` 的私有 IPv4。
     - **外迴圈紅燈**（`dist` 以 `a01decb` 建置，`startServer` 尚未接線）：`bash scripts/test-http-api.sh` 結束碼 1，既有段落全過，停在 `✗ SCN-001: http://{LAN_IP}:{port}/v1/health 應連線被拒（curl 結束碼 7），實際結束碼 0`，也就是改動前區網連得上。同一個 `dist` 手動執行：`serve --host 0.0.0.0` 與 `serve --ui --host 0.0.0.0` 都是 `error: unknown option '--host'`（結束碼 1）；`MEMORIA_HOST=999.1.1.1 serve` 不報錯、一直監聽到 `timeout 5` 結束（結束碼 124）。
     - **綠燈**：重建 `dist` 後同一命令結束碼 0，約 7～8 秒；段落輸出逐條對應 SCN-001、SCN-002、SCN-004、SCN-005（空字串、環境變數、旗標蓋過環境變數的兩個方向）、SCN-006、SCN-007（三種位址的人類可讀與 `--json`，以及 `setup --serve` 的人類可讀與 JSON）、SCN-008 三列、SCN-009。實際錯誤訊息（`❌ 執行失敗:` 之後）：`--host 的值 "not-an-ip" 不是 IP 位址（只接受 IP 字面值，例如 127.0.0.1、0.0.0.0、::1）`、`MEMORIA_HOST 的值 "999.1.1.1" 不是 IP 位址（…）`、`--host 的值 "192.0.2.1" 無法監聽：這台機器沒有這個位址`、`--ui 只監聽 127.0.0.1，不接受 --host（收到 "0.0.0.0"）`。
     - **mutation**：把 `startServer` 改成預設來源時 `listen(port)` 不帶 host（改動前的行為），重建後 `test-http-api.sh` 結束碼 1，停在同一句 `✗ SCN-001: … 應連線被拒（curl 結束碼 7），實際結束碼 0`。還原後重建，`grep -c MUTATION src/server.ts` 為 0，同一命令結束碼 0。
     - **SCN-002 的 service 定義**：[scripts/service-manager-driver.mts](../../../scripts/service-manager-driver.mts) 補斷言：systemd unit 的 `ExecStart` 整行等於 `… "serve" "--port" "3917" "--json"`、LaunchAgent 的 `ProgramArguments` 以 `serve`、`--port`、`4917`、`--json` 結尾，兩者都不含 `--host` 或 `MEMORIA_HOST`。這是 characterization，`test-service-manager.sh` 一開始就綠（結束碼 0）。另以暫存腳本把 `--host` 塞進兩份產生的內容，同樣的 regex 都判為不符，確認斷言抓得到。
     - **SCN-009 的位置**：計畫原本把 `--ui --host` 被拒與 `MEMORIA_HOST=0.0.0.0` 下 `--ui` 的檢查放在 `scripts/test-ui-http.sh`。它直接呼叫 `startServer`、不經 CLI，驗不到旗標解析與結束碼，所以改放在 `test-http-api.sh` 的 SCN-009 段落：結束碼 1 與 stderr 三個關鍵字、port 沒有監聽、`MEMORIA_HOST=0.0.0.0` 時只有 `127.0.0.1:{port}`、`LAN_IP` 連線被拒、`/ui/` 回 200、`Host: {LAN_IP}:{port}` 與 `Origin: https://evil.example` 都回 403。`scripts/ui-http-driver.mts` 與 `test-ui-http.sh` 沒改，`test-ui-http.sh` 結束碼 0（含一般模式的 `startServer(0, home)` 路由檢查）。
     - **SCN-008「沒有任何 port 開始監聽」的限制**：腳本在行程結束後檢查該 port 沒有監聽；行程存活期間沒有輪詢。驗證錯誤在 `listen` 前拋出（程式路徑），`EADDRNOTAVAIL` 本來就沒有監聽成功。
     - **其他檢查**：`pnpm run check` 結束碼 0；`pnpm run test:unit` 46 個全過；`node dist/cli.mjs serve --help` 列出 `--host <addr>`。
     - **精煉**：code-simplify 檢查本步驟的 diff，沒有需要改的地方（no-op），沿用上面的綠燈。
     - **detect_changes**：步驟 2、3 提交前各跑一次 `detect_changes`（repo `Memoria`，scope staged），兩次都回 `No changes detected`。GitNexus 索引的是主工作區，看不到 worktree 的差異，所以這個 0 不是證據；實際受影響的 symbol 是 `src/server.ts` 的 `startServer`（簽章多 `options.host`、回傳多 `host`）與新增的 `resolveServeHost`、`hostSourceLabel`、`isLoopbackHost`、`serveUrl`、`nonLoopbackWarning`，`src/cli/commands/serve.ts` 的 `registerServeCommand`，`src/cli/commands/setup.ts` 的 `registerSetupCommand`（含內部的 `stepLog`），對照 `git diff --stat main...HEAD -- src scripts tests`。
4. ✅ **步驟 4：既有回歸**（SCN-003 的第二個 Then）
   - 相依：步驟 3。
   - 產出：本步驟的證據段。
   - 完成判準：
     - 依根目錄 `AGENTS.md`「CI Parity Checklist」跑 static 與五個 E2E 組，以及 npm-install job 的三支 Linux 腳本；`release:package` 後跑 `test-no-clone-install`。依 project.md 地雷 M-4，以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME` 執行。
     - 以 `localhost` 連線的腳本一支都不改連線位址。
     - 在步驟 1 的 (a) 環境內重跑 `test-http-api` 與 `test-claude-code-adapter`，兩支都通過。
     - 推上分支跑 CI 不在本輪範圍（本輪不推送）；這項證據留到推送時補，並在 README 揭露。
   - 完成證據（2026-12-11，被測提交 `cb1d114`，Node 22.20.0；每支都以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME` 執行，跑的時候工作區只有步驟 5 的文件改動）：
     - **static**：`pnpm install`、`pnpm run check`、`pnpm run build`、`node dist/cli.mjs --help`、`pnpm run test:unit`、`bash -n install.sh`、`pnpm run release:docs-check` 結束碼全部 0。
     - **五個 E2E 組與 npm-install 組**（依 CI 順序，結束碼全部 0，秒數）：core：`test-pure-functions` 0.5、`test-smoke` 3.1、`test-cli-memory` 48.7、`test-memory-attributes` 14.9、`test-brief-scope` 11.1、`test-migrations` 2.4、`test-prune` 1.9、`test-utility-ranking` 2.1、`test-bootstrap` 6.9、`test-setup-onboarding` 25.4。adapters：`test-adapter-runtime` 1.0、`test-claude-code-adapter` 1.1、`test-codex-adapter` 1.5、`test-antigravity-adapter` 2.5、`test-utility-shadow` 1.1。wiki：`test-wiki-ingest` 0.4、`test-wiki-build` 0.3、`test-wiki-query-fileback` 0.4、`test-wiki-lint` 0.4。http-mcp：`test-memory-browser` 1.1、`test-ui-http` 1.4、`test-http-api` 7.1、`test-mcp-e2e` 6.1、`test-vector-recall` 60.5。repo：`test-repo-git-exec` 0.6、`test-repo-registry` 1.9、`test-repo-sync` 1.1、`test-repo-events` 1.9、`test-repo-summary` 8.4、`test-repo-promotion` 7.2、`test-repo-edge` 13.3、`test-repo-noninvasive` 1.0。npm-install：`test-installer-platform` 0.2、`test-service-manager` 0.4、`test-npm-install` 2.6。
     - 35 支合計 240.5 秒（`main` 上同一組的基準是 221～227 秒）；多出來的時間主要在 `test-vector-recall` 與 `test-cli-memory`，`test-http-api` 的新段落約多 5 秒。
     - **release**：`pnpm run release:package` 結束碼 0，之後 `bash scripts/test-no-clone-install.sh` 結束碼 0。
     - **以 `localhost` 連線的腳本沒改連線位址**：`git diff main...HEAD -- scripts` 只有 `test-http-api.sh`（新增段落與 `cleanup`，原有的 `SERVER_URL="http://localhost:${PORT}"` 沒動）與 `service-manager-driver.mts`（新增斷言）。
     - **隔離環境 (a) 重跑**：`bwrap --dev-bind / / --ro-bind {hosts-a} /etc/hosts --`，hosts-a 內容是 `::1 localhost`、`127.0.0.1 localhost`。判準對照：裡面的 `getent ahosts localhost` 依序回 `::1`、`127.0.0.1`；`dns.lookup('localhost', {all: true})` 回 `["::1","127.0.0.1"]`，預設 lookup 回 `::1`，`net.getDefaultAutoSelectFamily()` 是 `true`。在裡面跑 `test-http-api.sh` 結束碼 0（約 8 秒，含 issue-50 段落），`test-claude-code-adapter.sh` 結束碼 0（它以 `http://localhost:{port}` 連 `setup --serve` 起的伺服器，斷言 `additionalContext` 帶出種子記憶，所以 adapter 的 fail-open 不會造成假綠燈）。
     - **限制**：CI（`ubuntu-latest`）上沒有跑，SCN-007 的 `::1` 列與 SCN-001 的 `LAN_IP` 依賴 runner 有 IPv6 loopback 與非 loopback 的 IPv4，推送時要看 CI 結果確認；macOS 沒有實測。
5. ✅ **步驟 5：常青文件與 CHANGELOG**（SCN-010）
   - 相依：步驟 3；TBD-7 定案影響 CHANGELOG 的寫法。
   - 產出：README `## 涉及檔案` 的「文件」小節列出的檔案。
   - 完成判準：
     - `grep -n "localhost (default)" docs/OPERATIONS.md` 沒有結果；`grep -n "MEMORIA_HOST"` 在 SCN-010 列出的每個檔案都有結果；人工閱讀改寫的段落。
     - OPERATIONS 有 `localhost` 只解析到 `::1` 的已知限制段落：`grep` 得到 `::1`、`autoSelectFamily`、`http://127.0.0.1:3917` 與 `--host ::1`，人工閱讀確認寫的是 SDK、adapter 這類 Node 呼叫端與替代做法（SCN-010 增補）。
     - 中英文版本內容一致。
     - `pnpm run release:docs-check` 通過。
   - 完成證據（2026-12-11，不改變可觀察行為，以靜態檢查與人工閱讀作為等價證據）：
     - 改的檔案：`docs/OPERATIONS.md`（「HTTP server exposure」改寫，新增「Known limitation: `localhost` that resolves only to `::1`」小節）、`docs/CLI.md` 與 `.zh-TW.md`（命令列表的 `serve` 列、`--host`／`MEMORIA_HOST` 段落、Local memory workspace 段落改寫）、`docs/API.md` 與 `.zh-TW.md`（啟動說明）、`AGENTS.md`（HTTP API 段的啟動說明）、`docs/INSTALL.md`（Container 段落）、`CHANGELOG.md`（`[Unreleased]` 的 Breaking 與 Compatibility and upgrade）。各檔的最後驗證行都補上 2026-12-11 與 issue-50 的範圍。
     - `grep -n "localhost (default)" docs/OPERATIONS.md` 沒有結果（結束碼 1）。
     - `grep -c MEMORIA_HOST`：OPERATIONS 6、CLI.md 4、CLI.zh-TW.md 4、API.md 1、API.zh-TW.md 1、AGENTS.md 1、INSTALL.md 4、CHANGELOG.md 2；INSTALL 的 Container 段落內 3 行、AGENTS.md 的「HTTP API (Phase 1)」段內 1 行。
     - OPERATIONS 的已知限制小節內：`::1` 8 處、`autoSelectFamily` 2 處、`http://127.0.0.1:3917` 2 處、`--host ::1` 1 處；人工閱讀確認寫的是 SDK、`memoria adapter` 這類 Node 呼叫端、兩種連不上的情況與替代做法（SCN-010 增補）。
     - CHANGELOG `[Unreleased]` 的 Changed 第一列是粗體的「Breaking: memoria serve listens on 127.0.0.1 only by default.」；Compatibility and upgrade 寫明以 HTTP 從其他容器或主機連入的部署要設 `MEMORIA_HOST=0.0.0.0`，只用代稱 `downstream-http-sidecar`。
     - 中英文一致：CLI 與 API 的中英文段落逐句對照，內容相同。
     - `pnpm run release:docs-check` 結束碼 0（`Release doc sync check passed for v2.0.0`）。
     - 查過、沒改：`README.md`、`README.zh-TW.md`、`docs/INTEGRATIONS.md`、`.zh-TW.md`、`Dockerfile`、`docs/agents/architecture.md`，理由見 README 涉及檔案。INSTALL 的容器範例只寫容器內的啟動指令與 `docker run -e MEMORIA_HOST=0.0.0.0`，沒有實際建置映像驗證。

## 測試策略

| 驗收編號 | 測試層級與策略 |
| --- | --- |
| SCN-001 | `scripts/test-http-api.sh` 綁定位址段落：`ss` 監聽位址、`127.0.0.1` 回 200、`LAN_IP` 連線被拒、啟動訊息 |
| SCN-002 | 同一段落以 `setup --serve --json` 啟動；`scripts/service-manager-driver.mts` 斷言啟動指令不含 `--host` |
| SCN-003 | 步驟 1 的隔離環境探測（curl、Node `fetch`、`memoria adapter`）；步驟 4 的全套回歸與隔離環境內重跑兩支腳本 |
| SCN-004 | `test-http-api.sh`：`--host 0.0.0.0` 後 `LAN_IP` 與 `127.0.0.1` 都回 200 |
| SCN-005 | 單元測試覆蓋五列；`test-http-api.sh` 端到端驗「旗標蓋過環境變數」與「環境變數生效」兩列 |
| SCN-006 | `test-http-api.sh`：`MEMORIA_HOST=0.0.0.0` 下 `setup --serve --json`，`LAN_IP` 回 200 |
| SCN-007 | `test-http-api.sh`：三種位址的人類可讀輸出、`--json` 的 `host`、stderr 警告有無；`setup --serve` 的輸出 |
| SCN-008 | 單元測試覆蓋格式錯誤；`test-http-api.sh` 端到端驗三列的結束碼、訊息與沒有監聽 |
| SCN-009 | 單元測試覆蓋旗標拒絕與忽略環境變數；`scripts/test-ui-http.sh` 補端到端，既有 Host／Origin 斷言照跑 |
| SCN-010 | 靜態檢查：步驟 5 的 grep（含 OPERATIONS 的 `::1` 已知限制段落）、`release:docs-check` 與人工閱讀（不改變可觀察行為，記等價證據） |

新斷言放在 `test-http-api.sh`：它屬 http-mcp 組，已經負責以 `serve` 啟動伺服器的 HTTP 行為，不必新增腳本、改 CI 與 `AGENTS.md` 測試清單。純函式放 `tests/**/*.test.ts`，由 `test:unit` 自動發現。

## 檢查清單

- [ ] SCN-001～SCN-010 已核准，TBD-1～TBD-6、TBD-8 已定案（2026-12-11：Scenario 全部核准，SCN-010 增補後重新核准；TBD-1～TBD-7 定案；TBD-8 待另開 issue）
- [x] 步驟 1 的判準對照（`::1` 在前）與失敗對照組都有記錄
- [x] 改 `startServer` 前跑過 GitNexus impact；提交前跑過 `detect_changes`（它只看主工作區，對 worktree 回 0，見步驟 2、3 證據）
- [x] 每個會改變行為的步驟都有紅綠重構證據
- [x] 以 `localhost` 連線的既有腳本沒有改連線位址
- [x] 文件與 commit 訊息只用代稱 `downstream-http-sidecar`
- [ ] 本輪不推送、不合併、不發版
