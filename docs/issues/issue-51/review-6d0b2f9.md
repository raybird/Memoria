# 審查報告
- 範圍：完整交付範圍（增量覆審）
- Reviewed BASE SHA：38dcf8385b747f34db65cbe8c482771aa0d2a781
- Reviewed HEAD SHA：6d0b2f9482a4c23076a230ec7cc333e1432ccbc6
- Reviewed patch-id：21a224730dd1ae293ba745a98aade48192436f72
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，沒有參與本 issue 的規劃與實作
- 增量覆審：上一份報告 review-365e8d3.md（RETURN TO execute-task），增量範圍 `365e8d3..6d0b2f9`

審查日期：2026-12-12。

**增量覆審的條件**都成立：

- 365e8d3 有綁定它、記錄完整範圍的報告，而且是 6d0b2f9 的祖先；中間沒有 merge 提交，也沒有改寫歷史。
- `git merge-base main 6d0b2f9` 仍是 38dcf83，與上一份報告的 Reviewed BASE 相同。

**增量內容**：

- f863238：保存上一份報告，屬記帳。
- 6d0b2f9：修正上一份報告的 MUST FIX，記為 TBD-14 與計畫步驟 7。改動的檔案是 `src/server.ts`、`tests/request-guard.test.ts`、`scripts/test-http-api.sh`、`probe/check-callers.sh`、新增的 `probe/check-host-spellings.sh`、API 中英文、README 與 implementation-plan。
- 既有兩份報告自保存後沒有修改（`git diff f863238 6d0b2f9` 對兩份報告的差異是 0 行）。

**核准**：

- Gherkin 在 be1e9ed 與 HEAD 逐字相同。
- 用 acceptance.md 的推導命令（最後修改 `**核准來源**` 欄位行的提交）得到的仍是 `be1e9ed`，與 README 的 `**核准 commit**` 相同。
- 本輪沒有修訂規格，不需要重新核准。

## 問題與風險

- MUST FIX：無。上一份報告的 MUST FIX 已解決，見下方「上一份報告的 MUST FIX」。
- SHOULD FIX：無
- NICE TO HAVE：無

## 已查核維度

### 上一份報告的 MUST FIX

**以上一輪的步驟重現**：在 HEAD 原始碼上用 tsx 起四個伺服器，綁定位址分別是 `::ffff:127.0.0.1`、`127.0.0.2`、`::1` 與預設，都用暫存 `MEMORIA_HOME`。

- 綁 `::ffff:127.0.0.1` 時：
  - `new MemoriaClient('http://[::ffff:127.0.0.1]:P').health()` 回 `ok:true`，直接 `fetch` 回 200。上一輪這兩者都是 403。
  - `adapter claude-code --server` 用它印出的網址，additionalContext 帶出先用 `curl -g` 寫入的記憶。
- 其他綁定位址沒有退步：SDK 對 `127.0.0.2`、`[::1]`、`127.0.0.1`、`localhost` 都回 `ok:true`，直接 `fetch` 都是 200。

**獨立紅燈**：把 365e8d3 用 `git archive` 解到 scratchpad，放入 HEAD 的 `scripts/test-http-api.sh`、`probe/check-host-spellings.sh` 與 `tests/request-guard.test.ts`，在那份樹上建 `dist` 後執行：

- `test-http-api.sh` 結束碼 1，停在 `✗ SCN-004 ::ffff:127.0.0.1 fetch http://[::ffff:127.0.0.1]:P/v1/brief: 應回 200，實際「[::ffff:7f00:1]:P 403 …」`。
- `check-host-spellings.sh` 結束碼 1，只有 `[::ffff:7f00:1]:P` 與 `[::FFFF:7F00:1]:P` 兩列是 BAD，其他 42 列都符合。
- 單元測試 27 項中 2 項失敗，都是 `AssertionError`。

新的判準在改動前確實會變紅，而且只在改動涉及的那幾列變紅。

### 本輪重新查核的項目

| 檔案 | 查核 | 結論 |
| --- | --- | --- |
| `src/server.ts:291-316` `acceptedHostNames` 與 `isLocalHostHeader` | 實際產生的名稱、`new URL` 失敗的處理、走到這裡的條件 | 正確，見下方「新接受的寫法有沒有開出繞過」 |
| `src/server.ts:326` 錯誤訊息 | 開頭與文件是否一致 | 開頭仍是 `Forbidden: Host header`，與 API 中英文 `:64` 的表格一致；列出的名稱由同一個函式產生，綁 `::ffff:127.0.0.1` 時列出兩種寫法 |
| `tests/request-guard.test.ts` | 是否改用呼叫端實際送出的 Host；修改的斷言是否正當 | `:163-173` 同時驗原字面與 `new URL(printed).host`，並以 `[::ffff:7f00:${PORT}]` 的字面值確認 URL 確實會改寫，期望值不是用實作的規則重算。唯一被翻轉的斷言是綁 `[::ffff:127.0.0.1]` 時的 `[::ffff:7f00:1]`（403 改為放行），這正是 MUST FIX 要的行為。原本被擋的 `[0:0:0:0:0:0:0:1]`、`127.1` 仍在被擋的清單裡，清單另外擴充到 15 列 |
| `scripts/test-http-api.sh:631-654` | 判準能不能分辨 adapter 的 fail-open | 只新增 `fetch` 與 adapter 兩個檢查，既有斷言沒有改。adapter 的判準解析 `hookSpecificOutput.additionalContext`，要求含有先寫入的 `guard write`；fail-open 時是空字串，一定失敗 |
| `probe/check-callers.sh` | 第二段的判準，以及第一段的判準是否變弱 | 第二段起一個綁 `::ffff:127.0.0.1` 的伺服器，對印出的網址跑 `curl -g`、`fetch`、兩個 Node 版本的 SDK、claude-code 與 codex adapter。adapter 的判準從「整個 JSON 含 `TS`」收緊成「additionalContext 含 `TS-first`」，比上一輪更嚴 |
| `probe/check-host-spellings.sh` | 判準可不可信 | 用原始 socket 送 Host，不經 curl 或 `fetch` 改寫；逐列比對狀態碼，連線錯誤也算不符。在改動前的程式上恰好那兩列變紅（見上），判準可信。reviewer 另用自己的原始 socket 腳本抽驗，見下表 |
| API 中英文 `:64` | 與程式是否一致 | 寫明綁定位址接受兩種寫法（印出的寫法與 URL 改寫後的寫法），其他寫法（`127.1`、`0x7f000001`、展開的 IPv6、其他 `127.x.x.x`）被拒，與實作和實測都相符。中英文內容一致 |
| implementation-plan 步驟 6、7 | 對上一輪不實敘述的更正方式 | 步驟 6 原句刪掉了不實的後半句，另加一段 NOTE，寫出原本的說法、錯在哪裡、為什麼測試沒抓到，並指向步驟 7。歷史沒有被抹掉，更正方式恰當。步驟 7 的紅綠燈、取捨（不把 Host 解析成 IP，以免放寬到所有等價寫法）與修改過的斷言清單，都和 reviewer 的重現相符 |
| README TBD-14、Timeline | 是否如實 | TBD-14 寫出問題、裁決來源（顧問依使用者 2026-12-11 的委派決定）、做法與未採用的方案，並寫明不改 Gherkin；Timeline 加了一列。內容與實際相符 |

### 新接受的寫法有沒有開出繞過

**每種綁定位址接受哪些名稱**：用 tsx 呼叫 `bindFacts` 與 `checkRequest`，從錯誤訊息讀出可接受的名稱清單。

| 綁定位址 | 可接受的名稱 |
| --- | --- |
| `127.0.0.1` | `localhost`、`127.0.0.1`、`[::1]` |
| `127.0.0.2`、`127.255.255.254` | 上列，再加綁定位址本身 |
| `::1` | `localhost`、`127.0.0.1`、`[::1]` |
| `::ffff:127.0.0.1` | 上列，再加 `[::ffff:127.0.0.1]` 與 `[::ffff:7f00:1]` |
| `::ffff:127.1.2.3` | 上列，再加 `[::ffff:127.1.2.3]` 與 `[::ffff:7f01:203]` |
| `0.0.0.0`、`::` | 不檢查 Host（`checkHost:false`），不會走到 `acceptedHostNames` |
| 位址未知（`null`）或 pipe | 只接受 `localhost`、`127.0.0.1`、`[::1]` |

多出來的只有 IPv4 對應位址的十六進位寫法，它仍是同一個 IP 字面值；攻擊者沒辦法讓瀏覽器對他的網頁送出 IP 字面值的 Host。

**`new URL` 失敗的情況**：`acceptedHostNames` 只會收到 `bindFacts` 產生的 loopback IP 字面值，`new URL` 不會失敗。reviewer 另外直接塞了 `[`、`evil example`、`[zz]`、空字串這幾種 `bindFacts` 不會產生的值，都不會丟出例外，Host `x:1` 照樣回 403。

**抽驗**：用 reviewer 自己的原始 socket 腳本，對 HEAD 原始碼起的伺服器送 Host。

| 綁定位址 | Host 寫法 | 結果 |
| --- | --- | --- |
| `::ffff:127.0.0.1` | `[::ffff:7f00:1]:1`、`[::FFFF:7F00:1]`、`[::ffff:127.0.0.1]:9`、`127.0.0.1:1` | 200 |
| `::ffff:127.0.0.1` | `[::ffff:7f00:01]`、`[::ffff:7f00:2]`、`[0:0:0:0:0:ffff:7f00:1]`、`[::ffff:127.1]`、沒有方括號的 `::ffff:7f00:1:1`、`[::ffff:7f00:1].:1`、`[::ffff:7f00:1]x`、`evil.example`、空的 Host | 403 |
| `127.0.0.2` | `127.0.0.2:5` | 200 |
| `127.0.0.2` | `127.0.0.2.`、`127.2`、`[::ffff:7f00:2]`、`evil.example` | 403 |
| 預設 `127.0.0.1` | `localhost:1` | 200 |
| 預設 `127.0.0.1` | `[::ffff:7f00:1]`、`[::ffff:127.0.0.1]`、`127.1`、`evil.example`、`localhost:` | 403（第二種寫法只在綁 IPv4 對應位址時才加入） |

上一輪驗過會被擋的寫法都仍然被擋，沒有找到新的繞過。DNS rebinding 送出的 Host 一定是攻擊者的網域名稱，這次的改動沒有碰到名稱的比對。

### reviewer 實跑的驗證

所有指令都以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST` 開頭，自己起的行程以 PID 關掉，最後確認沒有殘留。協調者的全套 E2E（`e2e-r4`，35 支，結束碼全部 0）印出 `DONE` 之前，reviewer 只讀碼，以及用 tsx 從原始碼起自選 port 的伺服器。之後在 HEAD 重建 `dist`：

- `pnpm run build`、`node dist/cli.mjs --help`、`pnpm run check` 結束碼都是 0。
- `pnpm run test:unit` 73 項全過；`pnpm run release:docs-check` 通過；改過或新增的三支腳本都通過 `bash -n`。
- `bash scripts/test-http-api.sh` 結束碼 0：
  - 綁 `127.0.0.2`：curl 200，`fetch`（Host `127.0.0.2:P`）200，adapter 帶出記憶。
  - 綁 `::ffff:127.0.0.1`：curl 200，`fetch`（Host `[::ffff:7f00:1]:P`）200，adapter 帶出記憶。
  - 兩者的 `localhost:9000` 都是 200，`evil.example` 都是 403。
- `probe/check-host-spellings.sh` 結束碼 0，44 列都是 ok。
- `probe/check-callers.sh`（Node 22.16.0 與 22.20.0）結束碼 0。第二段裡兩個版本的 SDK 都是 `all ok`，claude-code 與 codex 都帶出記憶。

### 沿用的結論

本輪改動只在 Host 名稱的可接受清單，Origin、Content-Type、`bindFacts` 與埠號語法的程式都沒有改。協調者本輪的全套 E2E 全綠；reviewer 重跑的 `test-http-api.sh` 與兩支探測腳本也全綠。所以沿用上一份報告的下列結論：

- 放寬後 Host 規則的繞過嘗試（名稱只比對文字、埠號只檢查是不是數字）。
- `bindFacts` 對未知位址、pipe、非 loopback 與各種 loopback 位址的行為。
- 重新核准紀錄符合 acceptance.md。
- 埠轉發探測的紅綠燈。
- 常青文件中 OPERATIONS、AGENTS.md、CHANGELOG 的結論。這三份只寫「綁定位址」，修正後仍然成立。

其餘沿用 review-365e8d3.md，以及它沿用的 review-3a34aa6.md。

### 本輪新增的限制

- 仍然沒有用瀏覽器直接確認打 `http://[::ffff:127.0.0.1]:P` 的結果。reviewer 再試了一次 headless Chrome，net log 裡完全沒有發出對這個網址的請求，原因沒有追查。改用原始 socket 送 `[::ffff:7f00:1]:P`（瀏覽器依 URL 標準會送的寫法）確認回 200。
- 一般模式本來就不服務瀏覽器，這一項不影響判定。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
