# 審查報告
- 範圍：完整交付範圍（增量覆審）
- Reviewed BASE SHA：38dcf8385b747f34db65cbe8c482771aa0d2a781
- Reviewed HEAD SHA：365e8d38462c7c0528317855bb6e24f13a0deabb
- Reviewed patch-id：3be97f0798fd4d97da373d4f285d1afb3b087523
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，沒有參與本 issue 的規劃與實作
- 增量覆審：上一份報告 review-3a34aa6.md（PASS），增量範圍 `3a34aa6..365e8d3`

審查日期：2026-12-12。

增量覆審的條件都成立：

- 3a34aa6 有綁定它、記錄完整範圍的報告，而且是 365e8d3 的祖先，中間沒有 merge 提交，也沒有改寫歷史。
- `git merge-base main 365e8d3` 仍是 38dcf83，與上一份報告的 Reviewed BASE 相同。

增量有三個提交：

- e947049：保存上一份報告，屬記帳。
- be1e9ed：修訂 SCN-004、SCN-009 並記錄重新核准。
- 365e8d3：程式、測試、探測腳本與文件。

增量是在處理上一份報告的建議：使用者對兩項 `需決策` 選了協調者的建議，即 TBD-9 選 (B)、TBD-10 選 (A)。三項 NICE TO HAVE 記為 TBD-11～TBD-13。依流程契約 2.8，本報告只對增量帶進來的問題提出新建議。

核准基線：

- `**核准 commit**` 是 `be1e9ed`。用 acceptance.md 的推導命令（最後修改 `**核准來源**` 欄位行的提交）得到的也是 be1e9ed。
- be1e9ed 與 HEAD 的 `## Gherkin 驗收劇本` 到 `## Gherkin 核准紀錄` 區段逐字相同。
- 2cde384 到 be1e9ed 之間，劇本只改了 SCN-004（標題、Given、Examples）與 SCN-009（多一個 And）。
- 核准來源加了一句，寫明日期、觸發修訂的 TBD-9 與 TBD-10，以及重新核准的 SCN-004 與 SCN-009；舊基線 `2cde384` 記在 Timeline；單行「全部 Scenario 於 2026-12-11 核准」也符合。
- 結論：符合 acceptance.md「規格修訂的查核」與核准紀錄的寫法。

## 問題與風險

- **MUST FIX**：綁在 `::ffff:127.0.0.1` 時，repo 自己的 SDK 與 adapter 連 `serve` 印出的網址會回 403。這違反 TBD-10 的定案，計畫證據的說法也不符實際。
  - 原因：`bindFacts` 用 Node 回報的寫法當作可接受的名稱（`src/server.ts:332`），得到 `[::ffff:127.0.0.1]`，`isLocalHostHeader` 再以文字比對（`src/server.ts:293-298`）。但 WHATWG URL 會把 `http://[::ffff:127.0.0.1]:P` 正規化成 `[::ffff:7f00:1]:P`。Node 內建 `fetch`（undici）照這個寫法送 Host，SDK 的 `MemoriaClient` 用的就是它。
  - 重現步驟（暫存 `MEMORIA_HOME`，HEAD 原始碼）：
    1. `node --import tsx src/cli.ts serve --host ::ffff:127.0.0.1 --port 48541`，啟動訊息是 `http://[::ffff:127.0.0.1]:48541`。
    2. `new MemoriaClient('http://[::ffff:127.0.0.1]:48541').health()` 回 `ok:false`，`error` 為 `Forbidden: Host header "[::ffff:7f00:1]:48541" does not name this server; ... [::ffff:127.0.0.1] are accepted (any port)`。直接 `fetch(url + '/v1/health')` 回 403。
    3. `memoria adapter claude-code --server 'http://[::ffff:127.0.0.1]:48541'` 收到 `UserPromptSubmit`，輸出 `"additionalContext":""`。adapter 是 fail-open，所以 hooks 會靜默失效。
    4. 只有 `curl -g` 照原字面送 Host，才回 200。
  - 為什麼是 MUST FIX，而不只是已揭露的限制：
    - README:237 的 TBD-10 本身就點名 `--host ::ffff:127.0.0.1`，定案寫「伺服器印出的網址一定能用」。
    - `docs/issues/issue-51/implementation-plan.md:234` 把限制寫成只影響瀏覽器，並寫「curl、SDK 照印出的網址送不受影響」，實測 SDK 是 403，屬於不實回報。
    - `docs/API.md:64` 與 `docs/API.zh-TW.md:64` 把 `[::ffff:127.0.0.1]` 列為可接受的寫法；`:69` 又寫非瀏覽器呼叫端透過 serve 印出的網址連線就不必改，並說 SDK 與 adapter 都符合。這兩處與實際行為衝突。
  - 測試為什麼沒抓到：
    - E2E（`scripts/test-http-api.sh:633-645`）用 `curl -g`，送出的 Host 是原字面。
    - 單元測試「accepts the URL serve prints」（`tests/request-guard.test.ts:145-150`）直接拿 `serveUrl()` 的字串當 Host。
    - 兩者模擬的都是不正規化的 curl，沒有模擬 SDK 實際送出的 Host。
  - 建議修法（不需要使用者決定，因為它只是讓 TBD-10 的定案成立）：
    - 綁定位址另外多接受它的 WHATWG 正規化寫法，例如 `new URL(serveUrl(address, port)).hostname`，得到 `[::ffff:7f00:1]`。這仍是同一個 IP 字面值，攻擊者沒辦法讓瀏覽器對他的網頁送出它，不會開出繞過。
    - 單元測試改用 `new URL(serveUrl(...)).host` 當 Host，或兩種寫法都驗。
    - E2E 或探測腳本加一個以 SDK（或 Node `fetch`）連印出網址的檢查。
    - 更正 `implementation-plan.md:234` 的說法。
  - 如果使用者寧可不修，那就偏離了 TBD-10 的定案，要重新取得同意，並同步改正 API 中英文件的 `:64` 與 `:69`。
- SHOULD FIX：無
- NICE TO HAVE：無新增

## 已查核維度

### 本輪重新查核的項目與理由

增量範圍內每個變動檔案都有結論：

| 檔案 | 查核 | 結論 |
| --- | --- | --- |
| `src/server.ts` | Host 規則、`bindFacts`、錯誤訊息，以及它們和 issue-50 的 `isLoopbackHost`、`serveUrl` 是否一致。Origin 與 Content-Type 規則沒有改（diff 只動 Host 相關的程式與 `requestFacts`） | 名稱比對與埠號語法正確；IPv4 對應位址的印出網址見 MUST FIX |
| `tests/request-guard.test.ts` | 修改的斷言能不能由規則改變解釋；期望值是不是字面值 | 改過的兩個斷言（「另一個埠號」「沒有埠號」）都直接對應 TBD-9；其他既有斷言只把測試資料的 `port: PORT` 換成 `boundHost`，期望值沒有變；沒有放鬆不相干的斷言 |
| `scripts/test-http-api.sh` | 刪掉了什麼 | 只刪掉檔頭註解一行、SCN-004 的標題與迴圈那一行；原本六列的期望值都保留在新迴圈裡。issue-50 與更早的段落沒有改（`git diff 3a34aa6..HEAD --stat -- scripts tests` 只有這兩個檔，`tests/serve-host.test.ts` 沒動） |
| `probe/run-port-forward-check.sh` | 讀過腳本，在 HEAD 與 3a34aa6 各跑一次 | 判準會變紅，結論成立 |
| 常青文件（API 中英文、OPERATIONS、AGENTS.md、CHANGELOG） | 有沒有同步新規則、錯誤訊息開頭是否一致 | 都改成新規則，`Forbidden: Host header` 開頭與程式相同；TBD-11 的空行已補（`AGENTS.md:248-250`）。API `:64`、`:69` 與實際行為的衝突見 MUST FIX |
| README、implementation-plan | 重新核准的紀錄、TBD-9～TBD-13 的記錄、步驟 6 的證據 | 重新核准符合規定；TBD-11 已修、TBD-12 已修、TBD-13 不修並寫了理由，三項 NICE TO HAVE 的去向都如實記錄；`implementation-plan.md:234` 的 SDK 說法不實 |

### reviewer 實跑的驗證

所有指令都以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST` 開頭，用暫存 `MEMORIA_HOME`，自己起的行程以 PID 關掉。協調者的全套 E2E（`e2e-r3`，35 支，結束碼全部 0）印出 `DONE` 之前，reviewer 只以 tsx 從原始碼起伺服器。之後才在 HEAD 重建 `dist`：

- `pnpm run build` 結束碼 0，`node dist/cli.mjs --help` 結束碼 0，`pnpm run check` 結束碼 0。
- `pnpm run test:unit`：73 項全過，0 失敗。
- `pnpm run release:docs-check` 通過。
- `bash scripts/test-http-api.sh` 結束碼 0。SCN-004 的 13 列與兩個綁定位址區塊都符合預期：綁 `127.0.0.2` 時印出的網址回 200、`localhost:9000` 回 200、`evil.example` 回 403；綁 `::ffff:127.0.0.1` 時結果相同（這個區塊用 `curl -g`）。
- `bash scripts/test-ui-http.sh` 結束碼 0。
- `probe/run-port-forward-check.sh`：HEAD 上結束碼 0，經轉發埠的四個請求回 200，攻擊者的 Host 回 403，直連 stats 為 `1/1`。**獨立紅燈**：把 3a34aa6 用 `git archive` 解到 scratchpad、建 `dist`，放入同一支腳本執行，結束碼 1，四個請求都回 403。
- `probe/run-browser-check.sh`：HEAD 上結束碼 0，六個請求都是 403，stats 與 knowledge 不變，沒有殘留的 Chrome 行程。
- `probe/check-callers.sh`（Node 22.16.0 與 22.20.0）結束碼 0。
- 埠轉發的另一次重現：reviewer 自己寫一支 `node:net` 轉發器（48549 轉到 48543），用 Chrome 開 `http://localhost:48549/v1/health` 回 200；再讓 `evil.example` 解析到 127.0.0.1，開 `http://evil.example:48549/v1/brief`，回 403 與新的錯誤訊息。
- SDK 對 `http://127.0.0.2:P`、`http://[::1]:P` 回 `ok:true`；對 `http://[::ffff:127.0.0.1]:P` 回 403（MUST FIX）。

### 繞過嘗試（放寬後的 Host 規則）

用原始 socket 對 HEAD 的伺服器送：

| 綁定 | Host 寫法 | 結果 | 判定 |
| --- | --- | --- | --- |
| 127.0.0.1 | `localhost:1`、`localhost:0`、`LOCALHOST:9`、`[::1]:7`、`127.0.0.1:65536`、`localhost:99999999999999999999`、`localhost:1 `（尾端空白會被 Node 去掉） | 200 | 符合「名稱對、埠號只要是數字」；埠號超出範圍或位數很多也無害，攻擊者沒辦法讓瀏覽器在別的名稱下送出這些 |
| 127.0.0.1 | `localhost:`、`localhost:+1`、`localhost: 1`、`localhost:-1`、`localhost:1e3`、`localhost:0x10`、全形或阿拉伯數字的埠號 | 403 | 埠號語法有檢查 |
| 127.0.0.1 | `127.0.0.2:P`、`127.0.0.1.:P`、`[::1%25lo]:P`、`[::1]x:1`、`[::1]]:1`、`[[::1]]:1`、`local host:1`、帶 tab 的寫法、`localhost.evil.example:1`、`localhost%00.evil:1`、`localhost,evil.example`、逗號串起的兩個 Host（任一順序）、`evil.example:P` | 403 | 正確 |
| 127.0.0.2 | `127.0.0.2:P`、`127.0.0.2:1`、`127.0.0.2`（沒有埠號）、`localhost:P`、`127.0.0.1:P` | 200 | 符合 TBD-10；`127.0.0.1` 雖然不是綁定位址也放行，但無害 |
| 127.0.0.2 | `127.0.0.3:P`、`127.0.0.2.:P`、`127.000.000.002`、`0x7f000002`、`127.2`、`2130706434`、`[::ffff:127.0.0.2]`、`evil.example:P` | 403 | 等價寫法照文件拒絕；不是繞過 |
| ::1 | `[::1]:P`、`[::1]` | 200 | 正確 |
| ::1 | `[::0001]`、`[0::1]`、`[::1%lo]`、沒有方括號的 `::1:P`、`evil.example:P` | 403 | 正確 |

用 Chrome 159 headless 試 rebinding（每次新建 `--user-data-dir`，`--host-resolver-rules` 只解析本機名稱）：

- 綁 `127.0.0.2`、讓 `evil.example` 解析到 127.0.0.2：開 `http://evil.example:P/v1/brief` 回 403。直接開印出的 `http://127.0.0.2:P/v1/health` 回 200。
- 埠轉發加 rebinding：`evil.example:轉發埠` 回 403。

DNS rebinding 送出的 Host 一定是攻擊者的網域名稱，不比埠號沒有讓它通過；綁定位址是 IP 字面值，攻擊者的網頁沒辦法讓瀏覽器以它當 Host。沒有找到新的繞過。TBD-9 接受的代價（本機另有一個保留 Host 的代理，而瀏覽器頁面就在那個代理的來源上）已寫在 README，本輪沒有另外重現。

### bindFacts 與 issue-50 的一致性

- `bindFacts` 讀取 `server.address()`：
  - 位址未知（null 或 pipe 字串）時開啟 Host 檢查，但沒有綁定位址可接受。
  - 非 loopback 位址（`0.0.0.0`、`::`、`::ffff:192.0.2.1`）不檢查 Host。
  - loopback 位址開啟檢查，綁定位址取 Node 回報的寫法，IPv6 加方括號。這與 `isLoopbackHost`、`serveUrl` 用的是同一個位址字串。單元測試涵蓋這幾種情況，reviewer 以 `127.0.0.2`、`::1`、`::ffff:127.0.0.1` 的實際伺服器確認過。
- 「印出的網址一定連得上」只有在用戶端不正規化 Host 時成立：curl 成立；Node `fetch`、SDK、adapter 與瀏覽器在 IPv4 對應位址時不成立（MUST FIX）。
- `127.0.0.2`、`::1` 經 WHATWG 正規化後寫法不變，所以 SDK 照常可用。
- 實作者揭露的瀏覽器限制只寫在計畫證據裡。如果改用建議的修法同時接受正規化寫法，瀏覽器的限制會一起消失，常青文件就不必另外說明；如果不修，這個限制連 SDK 都受影響，只寫在計畫裡不夠。

### 沿用的結論

上一份報告的下列結論本輪確認不受增量影響，沿用：

- SCN-001、SCN-002、SCN-003、SCN-005、SCN-006、SCN-007、SCN-008 的查核。Origin 與 Content-Type 的程式沒改；本輪 E2E、瀏覽器與呼叫端的探測都重跑為綠。
- 上一輪 Origin 與 Content-Type 的各種繞過嘗試、`--ui` 不受影響（`test-ui-http` 綠，`src/ui` 沒有差異）、架構與公開 repo 規則的結論。

其餘沿用 review-3a34aa6.md。

### 本輪新增的限制

- 沒有用瀏覽器直接確認打 `http://[::ffff:127.0.0.1]:P` 會得到 403：headless Chrome 對這個網址的 `--dump-dom` 沒有輸出，原因沒有追查。改用 curl 送正規化後的 `[::ffff:7f00:1]` 確認回 403，並用 Node `new URL` 確認了正規化的結果。
- Firefox、Safari 同樣沒測。

## 流程判定
RETURN TO execute-task
