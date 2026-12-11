# 審查報告
- 範圍：完整交付範圍
- Reviewed BASE SHA：38dcf8385b747f34db65cbe8c482771aa0d2a781
- Reviewed HEAD SHA：3a34aa620de2a67c1b65d29a74d7c7ca9e35e826
- Reviewed patch-id：becae7474a7428777489227d6ab342465f1d9c77
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，沒有參與本 issue 的規劃與實作

審查日期：2026-12-11。範圍核對：`git merge-base main 3a34aa6` 為 38dcf83，`main` 就是 38dcf83；`git diff 38dcf83 3a34aa6 | git patch-id --stable` 得 becae74…；工作區乾淨。BASE..HEAD 共 5 個提交、20 個檔案：程式 1 個（`src/server.ts`）、測試 2 個（`tests/request-guard.test.ts`、`scripts/test-http-api.sh`）、常青文件 6 個（`AGENTS.md`、`CHANGELOG.md`、`docs/API.md`、`docs/API.zh-TW.md`、`docs/OPERATIONS.md`）、issue 文件 2 個與探測腳本 10 個。沒有 lockfile 或依賴變更。

核准：`**核准 commit**` 為 `2cde384`。2cde384 與 HEAD 的 `## Gherkin 驗收劇本` 到 `## Gherkin 核准紀錄` 區段逐字相同，也與核准來源指名的 `e4b9543` 相同。rebase 前後的對應（`dc85987`→`2cde384`、`1b04e74`→`e4b9543`、`8235db9`→`66bc41a`）reviewer 以 `git patch-id --stable` 逐一比對，三組都相同。`**核准來源**` 在 3a34aa6 只把引用的 SHA 從 `1b04e74` 換成 rebase 後的 `e4b9543`，核准內容沒有變。

## 問題與風險

- MUST FIX：無
- SHOULD FIX `需決策`：經埠轉發連到 loopback 綁定的伺服器時，只要本機埠與伺服器埠不同就會被擋。`src/server.ts:288-293` 的 `isLocalHostHeader` 要求 Host 的 port 等於伺服器自己的 port，所以 `ssh -L 9000:localhost:3917`、`kubectl port-forward 9000:3917`，以及編輯器遇到埠被占用時自動換埠的轉發，送出的 `Host: localhost:9000` 都會回 403。reviewer 用一支 TCP 轉發器（127.0.0.1:48531 轉到 48517）重現：經轉發回 403，`error` 是 `Host header "localhost:48531" does not name this server`；直連同一個伺服器回 200。這些呼叫端不是瀏覽器，也沒辦法改寫 Host。`docs/OPERATIONS.md:628-630` 與 CHANGELOG 只提到反向代理要送正確的 Host，沒有提到埠轉發。TBD-2 核准的規則寫的是「本機名稱加 port」，實作符合核准規則，所以這一項屬於核准範圍內沒有討論到的相容性代價。待決問題：埠轉發的情況要不要處理？可選做法：(A) 在 OPERATIONS 的殘餘風險與 CHANGELOG 的升級說明各補一句：埠轉發時本機埠要與伺服器埠相同；(B) Host 檢查只比對名稱、不比對 port。DNS rebinding 的 Host 一定是攻擊者的網域，只比名稱就擋得住；只看 port 才擋得到的情況，是本機另有一個保留 Host 的代理，而瀏覽器頁面就在那個代理的來源上。(B) 改動了核准的規則，要重新核准 SCN-004 的寫法。reviewer 建議 (A)：它只改文件，不動核准的規則。
- SHOULD FIX `需決策`：伺服器綁在 `127.0.0.1` 以外的 loopback 位址時，會擋下送到它自己印出的網址的請求。`isLoopbackHost` 把整個 `127.0.0.0/8` 與 IPv4 對應的 `::ffff:127.0.0.1` 都當成 loopback，因此 Host 檢查會開啟，但只接受 `localhost`、`127.0.0.1`、`[::1]`（`src/server.ts:286`）。reviewer 實測 `serve --host 127.0.0.2`：啟動訊息印 `http://127.0.0.2:P`，對這個網址的 curl 回 403；帶 `Host: localhost:P` 才回 200。`serve --host ::ffff:127.0.0.1` 也一樣（印 `http://[::ffff:127.0.0.1]:P`，單元測試 `tests/request-guard.test.ts:79` 也明確拒絕這個 Host）。`docs/API.md:64` 寫「bound to a loopback address (the default `127.0.0.1`, or `::1`)」，沒有提到其他 loopback 位址的情況。這個設定很少見，repo 內的呼叫端與 `downstream-http-sidecar` 都不受影響。待決問題：要不要接受綁定位址本身當 Host？可選做法：(A) 多接受綁定位址本身（例如 `serveUrl(address)` 的 authority），改動很小，但改動了核准的 Host 清單；(B) 只在 API 中英文件與 OPERATIONS 寫明這個限制；(C) 不處理。reviewer 建議 (B)，或在下一次因其他理由修改核准規則時一起採 (A)。
- NICE TO HAVE：`AGENTS.md:248` 新段落的上方有空行、下方沒有，所以原本接在「All responses…」段落後面的 `Recall hits promoted…`、`A hit from a state memory…` 兩行（`:249-250`）在渲染後會併進 issue-51 這一段。建議在 `:248` 後面補一個空行，或把新段落移到 `:250` 之後。
- NICE TO HAVE：`requestHasBody`（`src/server.ts:313-317`）看到 `Transfer-Encoding` 就判定有 body，所以長度為 0 的 chunked POST 沒帶 Content-Type 時會回 415。reviewer 實測 `node:http` 的 `req.write('')` 加 `end()`，對 `/v1/wiki/build` 回 415；`end()` 不寫入、`fetch` 不帶 body 或 `body: ''` 都回 200。TBD-3 的「沒有 body 的 POST 不要求 Content-Type」在這個寫法下不成立，不過目前沒有已知呼叫端這樣寫。要處理的話，可以在 API 文件寫明「chunked 一律視為有 body」，或者維持現狀。
- NICE TO HAVE（證據持久力）：`requestFacts`（`src/server.ts:321-333`）負責從監聽 socket 推出 `checkHost` 與 `port`，這段沒有單元測試，靠 `test-http-api.sh` 的 SCN-004 與 SCN-008 端到端覆蓋。實作者在 `implementation-plan.md:177` 已揭露這點，並用「Host 檢查一律開啟」的 mutation 證明 E2E 抓得到。在這裡記下，不影響判定。

## 已查核維度

### 驗收與證據

reviewer 執行的指令都以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST` 開頭。手動啟動的 memoria 都用 scratchpad 裡的暫存 `MEMORIA_HOME`，結束時以自己的 PID 關掉，最後用 `ss` 確認沒有殘留。協調者的全套 E2E（35 支，summary 最後一行 `DONE`，結束碼全部 0）跑完之前，reviewer 只做讀碼、`pnpm run test:unit`、`pnpm run check`，以及以 tsx 從原始碼起在自選 port 的伺服器。E2E 結束後，reviewer 在 HEAD 重建 `dist/`（`pnpm run build` 結束碼 0、`node dist/cli.mjs --help` 結束碼 0），再執行下列各項：

- `pnpm run check` 結束碼 0；`pnpm run test:unit` 結束碼 0，`tests 65 / pass 65 / fail 0`。
- `bash scripts/test-http-api.sh` 結束碼 0。issue-51 段落逐條印出 SCN-001、SCN-002（七列，每列都附對照組「會變」）、SCN-004（六個 Host）、SCN-006、SCN-007、SCN-008，最後一行 `[http] ok`。`bash scripts/test-ui-http.sh`、`bash scripts/test-claude-code-adapter.sh` 結束碼都是 0。
- `pnpm run release:docs-check`：`Release doc sync check passed for v2.0.0`。
- **獨立紅燈**：`git archive main` 解到 scratchpad，借用 worktree 的 `node_modules`，在那份樹以 tsx 起 `serve`（127.0.0.1:48519）。同時以 HEAD 原始碼起另一個（127.0.0.1:48517），兩邊送相同的請求：

  | 請求 | main | HEAD |
  | --- | --- | --- |
  | SCN-001：`Origin: https://evil.example`、`text/plain` 的 POST `/v1/recall` | 200 | 403 |
  | `Host: evil.example:P` 的 GET `/v1/brief` | 200 | 403 |
  | 不帶 Origin、`text/plain` 的 POST `/v1/remember` | 200 | 415 |
  | `Origin: null`、沒有 body 的 POST `/v1/wiki/build` | 200 | 403 |
  | 帶 Origin、`filePath:/etc/hostname` 的 POST `/v1/sources` | 200，`/etc/hostname` 被匯入成 source | 403，sources 仍是空的 |

  新規則確實改變了改動前的行為。

| 編號 | reviewer 的查核 | 結論 |
| --- | --- | --- |
| SCN-001 | E2E 段落實跑綠；手動對 HEAD 伺服器重送回 403，同一個請求在 main 上回 200（上表）。段落另以 `recall_telemetry` 筆數比對，並證明不帶 Origin 的同一個請求會加一筆，判準看得出寫入 | 通過 |
| SCN-002 | E2E 段落實跑綠，七列都有「被拒後不變、對照組會變」。讀過段落原文：`sources` 用暫存檔，`repos` 用 `Origin: http://localhost:8080`，`wiki/build` 用 `Origin: null` 且沒有 body，`dismiss` 確認 sync 後真的有 pending 摘要才開始比對 | 通過 |
| SCN-003 | 實作者的 `probe/run-browser-check.sh` 在 HEAD 的 `dist` 上重跑，結束碼 0。Chrome 159 headless 的 net log 中，三種跨來源寫入與 rebinding 的導覽、GET、POST 都是 `HTTP/1.1 403`，stats 與 knowledge 前後相同，沒有殘留的 Chrome 行程。reviewer 另寫一頁 8 種寫法，以同一頁分別打 main 與 HEAD（見下方繞過嘗試）：main 上 stats 從 `1/0` 變成 `5/4`、wiki 被重建，HEAD 上 8 個請求都是 403，stats 與 knowledge 不變 | 通過（限制：只有 Chrome） |
| SCN-004 | 單元測試五個 Host 的期望值都是字面值。E2E 段落實跑綠。手動測試：`--host ::1` 時 `[::1]` 回 200、`evil.example` 回 403；`0.0.0.0` 綁定時 rebinding 的 GET 回 200，符合 TBD-2 接受的殘餘風險 | 通過 |
| SCN-005 | 以 Node 22.16.0（`--version` 確認是 v22.16.0）跑 `probe/check-callers.sh`，結束碼 0：curl 四個請求 ok；SDK 在 22.16.0 與 22.20.0 全部 ok；下游寫法的重現 3 個 200；adapter claude-code 與 codex 都帶出記憶。reviewer 另讓 adapter 連一個死埠作對照，輸出沒有 `additionalContext`，所以這個判準不是 fail-open 造成的假綠燈。CI Parity 全套由協調者的 E2E 支持（35 支結束碼 0，含 antigravity adapter）；`git diff main..HEAD -- scripts` 只有 `test-http-api.sh` 一個檔，既有請求的標頭沒有改 | 通過 |
| SCN-006 | 單元測試與 E2E 實跑綠。手動補測：`Content-Type:  APPLICATION/JSON ;x` 回 200；`application/json , text/plain`、`application/vnd.api+json`、chunked 的 `text/plain` 回 415 | 通過 |
| SCN-007 | E2E 實跑綠；手動測 `fetch` 不帶 body、`body: ''`、`node:http` 的 `end()` 都回 200（chunked 空 body 的例外見 NICE TO HAVE） | 通過 |
| SCN-008 | E2E 實跑綠。reviewer 另外手動以 `--host 0.0.0.0` 起一次：`Host: memoria:P` 的 health 回 200，帶 Origin 的 remember 回 403 | 通過 |
| SCN-009 | 讀過 API 中英文新節（三條規則、狀態碼、`error` 開頭、順序、非 loopback 不檢查 Host、非瀏覽器呼叫端的條件），兩個語言逐句一致。AGENTS.md HTTP API 段、OPERATIONS 的殘餘風險（非 loopback 綁定、反向代理、無認證、只測 Chrome）、CHANGELOG 的 Breaking 與 Compatibility 都看過；`release:docs-check` 通過。文件中的 `error` 開頭與 `src/server.ts:299-310` 的字串逐一對照過 | 通過（埠轉發與其他 loopback 位址沒寫，見 SHOULD FIX） |

紅綠重構證據：步驟 2 的單元測試紅燈（19 項中 11 項 `AssertionError`，不是 import 錯誤）、綠燈與重構 no-op 都有記錄。步驟 3 有外迴圈紅燈（reviewer 已用 main 的程式獨立重現同一類請求回 200）、綠燈、三條規則各自的 mutation，以及「Host 檢查一律開啟」的 mutation。單元測試的期望值是 SCN 的字面值與步驟 1 擷取到的實際標頭，沒有用實作的規則重算，所以不是同義反覆。E2E 的每一個「不變」都附了「對照組會變」，判準本身會變紅。

### 繞過嘗試（攻擊者角度）

以原始 socket（`net.connect`）對 HEAD 伺服器送：

| 嘗試 | 結果 | 判定 |
| --- | --- | --- |
| HTTP/1.0、沒有 Host、沒有 Origin | 200 | 依 TBD-2 放行；瀏覽器一定送 Host |
| HTTP/1.0、沒有 Host、有 Origin | 403 | 正確 |
| HTTP/1.1 沒有 Host | 400（Node 的 `requireHostHeader`） | 不會進到 handler |
| 重複 Host（本機在前／evil 在前） | 200／403 | Node 只保留第一個；瀏覽器送不出重複的 Host |
| 重複 Origin、`ORIGIN:` 大寫、空的 Origin 值 | 都是 403 | 正確 |
| absolute-form 目標加上 evil Host | 403 | 正確 |
| absolute-form 目標 `http://evil.example:P/...` 加上 `Host: localhost:P` | 200 | 瀏覽器只對代理送 absolute-form，無法利用；記錄在此 |
| Host `127.1:P`、`[0:0:0:0:0:0:0:1]:P`、`0.0.0.0:P`、`localhost`（沒有 port）、空字串、`localhost:P:1`、`evil@localhost:P` | 都是 403 | 不會放行；前三者的寫法瀏覽器會正規化，不是合法呼叫端的寫法 |
| Host `localhost:0P`（port 前面補 0）、尾端空白 | 200 | 無害：攻擊者無法讓瀏覽器送出 `localhost` |
| chunked 加 `text/plain` | 415 | 正確 |
| 沒有 Content-Length 與 Transfer-Encoding，body 接在標頭後面（HTTP/1.1 與 1.0） | 400（body 被當成下一個請求或空 body） | 沒有寫入 |
| 同時有 Content-Length 與 Transfer-Encoding | 400（llhttp 拒絕） | 正確 |
| 重複 Content-Type（json 在前、text 在後） | 200 | Node 只保留第一個；瀏覽器送不出重複的 Content-Type |
| PUT、HEAD（evil Host）、OPTIONS 預檢（帶 Origin） | 404、403、403 | 正確；預檢失敗，所以非 simple 的跨來源請求也送不出去 |
| 帶 Origin 的 `Upgrade: websocket` 與 `Upgrade: h2c` | 403 | 正確 |
| 同一條 keep-alive 連線：先送被拒的請求再送合法請求 | 403 之後 200 | `req.resume()` 把 body 讀掉，連線仍可用 |

Chrome 159 headless（新建的 `--user-data-dir`，`--host-resolver-rules` 只解析 localhost 與 127.0.0.1，`--no-proxy-server`）從另一個本機 port 的頁面試了 8 種寫法：`sendBeacon`（text/plain Blob）、`referrerPolicy: 'no-referrer'` 的 no-cors fetch、`keepalive` 的 no-cors fetch 打 `/v1/sources`、sandbox iframe 裡的 text/plain 表單、`data:` iframe 裡的 no-cors fetch 打 `/v1/wiki/build`、simple XHR、cors GET `/v1/brief`、multipart 的 no-cors fetch。net log 顯示每一個都帶 `Origin`（sandbox 與 `data:` iframe 帶的是 `Origin: null`，no-referrer 仍然送出頁面的來源）。這 8 個請求在 main 上全部被處理（7 個 200，multipart 因 JSON 解析失敗回 400），在 HEAD 上全部回 403。沒有找到不帶 Origin 的瀏覽器寫入方式。

### 相關失敗面

| 輸入／狀態 | 預期 | 覆蓋 | 判定 |
| --- | --- | --- | --- |
| 呼叫端（SDK、adapter、curl、下游寫法）不送 Origin | 放行 | 步驟 1 的擷取，加上 reviewer 重跑的 `check-callers.sh` | 正確 |
| Node `fetch` 傳字串 body 但沒有設 Content-Type（undici 會補成 `text/plain;charset=UTF-8`） | 415 | reviewer 實測 | 符合 TBD-3；CHANGELOG 已寫明呼叫端要改 |
| `--ui` 模式 | 不受影響 | 讀碼：`startServer` 在 `options.ui` 時改用 `createUiRouter`（`src/server.ts:679-687`），不經過 `createServer`；`src/ui/` 沒有差異；`test-ui-http.sh` 綠 | 不受影響 |
| 綁定位址 `::1`／`0.0.0.0`／`127.0.0.2`／`::ffff:127.0.0.1` | loopback 時檢查 Host | reviewer 實測：前兩者符合預期，後兩者會擋下自己印出的網址 | 見 SHOULD FIX |
| 埠轉發換了本機埠 | 合法呼叫端 | reviewer 用 TCP 轉發器實測回 403 | 見 SHOULD FIX |
| 長度為 0 的 chunked POST | 視為沒有 body | reviewer 實測回 415 | 見 NICE TO HAVE |
| 被拒請求的 body 很大 | 不寫入、連線可用 | `req.resume()` 會讀完並丟棄，不受 `readBody` 的 413 上限限制 | 只消耗頻寬，不會寫入；沒有列為發現 |
| `createServer` 其他呼叫者 | 不受影響 | 簽章沒有改。GitNexus 索引停在 deadc1c，看不到 worktree，所以改用 grep：`src/cli/commands/serve.ts:13`、`setup.ts:499` 經 `startServer`；`scripts/ui-http-driver.mts:79` 的 legacy 伺服器連 `127.0.0.1`、送 JSON，`test-ui-http.sh` 綠 | 不受影響 |

### 需求、架構、安全、品質

- 需求：三條規則與 TBD-1 (a)、TBD-2 (a)、TBD-3 (b)、TBD-5 的定案逐字相符；沒有加 TBD-6 排除的關閉開關。
- 架構：檢查放在 `src/server.ts` 的請求入口，沒有碰 `src/core/`、`src/ui/` 與 SDK；`checkRequest` 是純函式，便於測試。在每個請求時從 `server.address()` 讀綁定位址，讓 Host 檢查跟著實際監聽的位址走，比計畫原本的「由 startServer 傳入」更不容易出錯。
- 安全：Origin 是主要防線，Host 擋 DNS rebinding，Content-Type 是第二層，三者都在讀 body 前判斷。錯誤訊息會回顯 Origin、Host、Content-Type，但回應的 Content-Type 是 `application/json`，回顯的內容只是請求者自己送出的值，沒有洩漏。跨來源而且不帶 Origin 的 GET（`<img>`、`<script>`）仍然會執行，但 GET 端點都是唯讀，回應也讀不到，見下方「測試抓不到的風險」。
- 品質：沒有跨步驟的重複邏輯；三條規則各一個 if，兩個小輔助函式，沒有過度設計。探測腳本放在 issue 目錄，`bash -n` 通過，沒有 `pkill` 或指向家目錄、真實資料的路徑。
- 公開 repo 規則：`git diff main..HEAD` 找不到家目錄路徑或下游專案的真實名稱，下游只出現代稱 `downstream-http-sidecar`。5 個提交訊息都沒有 `Co-Authored-By` 或 AI 署名。

### 測試抓不到的風險

- 防護的前提是瀏覽器對每一個跨來源寫入都送 Origin。這一點只在 Chrome 159 實測過；Firefox、Safari 與舊版瀏覽器沒有測（實作者已揭露）。CI 沒有瀏覽器，SCN-003 與 rebinding 都只有本機手動證據。
- 跨來源而且不帶 Origin 的 GET（`<img>`、`<script>`、`<link>`）會通過三條檢查，server 會執行。GET 端點都是唯讀，回應受同源政策保護讀不到；理論上能以載入成功或失敗推測某個 repository 或 session 存不存在，也能觸發 `summaries/pending?with_diff=true` 的 git 運算。這是改動前就存在的情況，不在本 issue 範圍，文件也沒有說 GET 一定會被擋。
- 非 loopback 綁定下的 DNS rebinding 讀取：依 TBD-2 接受，OPERATIONS 已寫明。

### 豁免、待確認與限制

- 沒有 Gate 豁免；TBD-1～TBD-8 都已解決，reviewer 沒有更動它們的狀態。上面兩項 `需決策` 交由協調者向使用者確認。
- reviewer 沒有驗到的項目：沒有在 Firefox、Safari 測；沒有在 CI 上跑（CI 結果要推送後才有）；`probe/run-probe.sh`（步驟 1，改動前的標頭擷取）沒有重跑，改用 main 對 HEAD 的直接比較取得紅燈；`test-antigravity-adapter` 與其他 E2E 引用協調者的全套結果，reviewer 自己只重跑了 `test-http-api`、`test-ui-http`、`test-claude-code-adapter`；也沒有擷取真正的 `downstream-http-sidecar` 程式送出的請求，只跑了寫法的重現。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
