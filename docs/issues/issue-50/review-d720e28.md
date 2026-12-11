# 審查報告
- 範圍：完整交付範圍
- Reviewed BASE SHA：deadc1cbcbc7fb66640c0e7ea13f0ceecaa045b4
- Reviewed HEAD SHA：d720e28209bf8bbea22ee84359284abbe4aa47e5
- Reviewed patch-id：c40d031b613aee2cc3ae6c6f69f6720dd5d8b136
- 獨立 reviewer：Claude（Opus 5.5）隔離 subagent，沒有參與本 issue 的規劃與實作

審查日期：2026-12-11。範圍核對：`git merge-base main d720e28` 為 deadc1c，`main` 就是 deadc1c；`git diff deadc1c d720e28 | git patch-id --stable` 得 c40d031…；工作區乾淨。BASE..HEAD 共 8 個提交、20 個檔案（程式 3 個：`src/server.ts`、`src/cli/commands/serve.ts`、`src/cli/commands/setup.ts`；測試 3 個：`tests/serve-host.test.ts`、`scripts/test-http-api.sh`、`scripts/service-manager-driver.mts`；常青文件 8 個；issue 文件與探測腳本 6 個）。沒有 lockfile 或依賴變更。HEAD d720e28 相對 95beb98 只改 issue README，所以程式面以 95beb98 建出的 `dist/` 驗證與以 HEAD 重建的 `dist/` 等價（reviewer 在 HEAD 重建後重跑，見下）。

核准：`**核准 commit**` 為 79f54ff；以 acceptance.md 的推導命令對 d720e28 查最後修改 `**核准來源**` 欄位的提交，也得 79f54ff。79f54ff 與 HEAD 的 `## Gherkin 驗收劇本` 到 `## Gherkin 核准紀錄` 區段逐字相同，核准後沒有修改規格。

## 問題與風險

- MUST FIX：無
- SHOULD FIX `需決策`：`docs/issues/issue-50/implementation-plan.md:143` 寫「推上分支跑 CI 不在本輪範圍；這項證據留到推送時補，並在 README 揭露」，`docs/issues/issue-50/implementation-plan.md:151` 也列為限制，但 README 沒有任何一處揭露（`## 待確認事項` 沒有對應列，也沒有 `## 現況` 外部狀態列）。這影響結案判斷：SCN-001 的 `LAN_IP` 段落與 SCN-007 的 `::1` 列依賴 runner 有非 loopback IPv4、IPv6 loopback 與 `ss`，在 CI（`ubuntu-latest`）上沒跑過；README 不寫的話，協調者把 `**狀態**` 改成 `已完成` 時看不到這項待觀察。待決問題：推送後的 CI 結果算不算本 issue 的待觀察項目？可選做法：(A) 在 `## 待確認事項` 補一列，記為「不影響本次交付」，並寫明推送時要看 http-mcp 組的 `test-http-api` 結果；(B) 視為待觀察項目，`**狀態**` 改用等待外部驗收窗，觸發事件是推送；(C) 不追。reviewer 建議 (A)：本機已在 Linux 上把整段跑綠，也確認在改動前的程式上會紅（見下）；CI 只是換台 Linux。(A) 和 (B) 都只改 README 記帳區段，不會讓本 PASS 失效。
- NICE TO HAVE：`docs/issues/issue-50/implementation-plan.md:189` 的檢查清單第一項仍是 `[ ]`，內文還寫「TBD-8 待另開 issue」。實際上 Scenario 全部核准、TBD-8 已由 issue-51 追蹤（README:214）。同檔 `:182` 的測試策略寫 SCN-009 在 `scripts/test-ui-http.sh` 補端到端，實際放在 `test-http-api.sh`，`:131` 的證據段有說明原因。兩處都是過時的記錄，不影響判定；implementation-plan.md 是凍結內容，要改就會讓 PASS 失效，建議下一次有其他理由改計畫時一起更正。
- NICE TO HAVE：`docs/OPERATIONS.md:578` 寫只監聽 `127.0.0.1` 後「other machines and containers cannot connect」，但沒說本機瀏覽器開的網頁仍然連得到，而且可以跨來源寫入；以 DNS rebinding 還可以讀回應。issue-51（TBD-8）已追蹤這一點，它的 OPERATIONS 更新也在範圍內。在 issue-51 合併前，讀者可能以為改成 loopback 就安全了。可在 issue-51 交付時處理。
- NICE TO HAVE：`setup --serve` 遇到不合法的 `MEMORIA_HOST`（例如 `localhost`），要等 preflight、init、verify、skill 都跑完、檔案已經寫入資料根，才在 serve 步驟以 `❌ 執行失敗` 結束（結束碼 1）。`--json` 的 stdout 也不會有 `{"step":"serve","ok":false}`（reviewer 實測，見下）。這與既有 `EADDRINUSE` 的處理方式相同，不違反 SCN-008（SCN-008 只規範 `serve`），只是解析 JSON 步驟的自動化看不到失敗的是哪一步。可考慮在 `setup` 開頭先呼叫 `resolveServeHost` 驗證位址。
- NICE TO HAVE：`src/server.ts:578` `serveUrl` 對帶 zone id 的 IPv6 位址（`fe80::1%lo`）印出 `http://[fe80::1%lo]:p`，URL 規範要寫成 `%25`。只影響啟動訊息的顯示，實際監聽不受影響。
- NICE TO HAVE（證據持久力）：`tests/serve-host.test.ts` 沒有 IPv4 對應寫法（`::ffff:127.0.0.1`）與展開寫法（`0:0:0:0:0:0:0:1`）的 loopback 案例；實作者已在 `implementation-plan.md:113` 揭露只以 `node -e` 手動確認。reviewer 以 tsx 重測這兩種與 `::ffff:7f00:1` 都判為 loopback、`::ffff:192.168.1.1` 不是。可補進單元測試，避免日後把 `BlockList` 換成字串比對時退化。

## 已查核維度

### 驗收與證據

reviewer 執行的指令都以 `env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST` 開頭，手動啟動的 memoria 都用 scratchpad 裡的暫存 `MEMORIA_HOME`，並以自己的 PID 關掉。協調者的全套 E2E（`dist` 建自 95beb98）跑完後（summary 最後一行 `DONE`，35 支結束碼全部 0），reviewer 才在 HEAD 重建 `dist`（`pnpm run build` 結束碼 0、`node dist/cli.mjs --help` 結束碼 0、`serve --help` 列出 `--host <addr>`），之後：

- `pnpm run check` 結束碼 0；`pnpm run test:unit` 結束碼 0，`tests 46 / pass 46 / fail 0`。
- `bash scripts/test-http-api.sh` 結束碼 0（8 秒），`LAN_IP=` 這台機器的私有 IPv4，issue-50 段落逐條輸出 SCN-001、002、004、005（四列）、006、007（三種位址與 setup）、008（三列）、009，最後一行 `[http] ok`。
- `bash scripts/test-ui-http.sh`、`bash scripts/test-service-manager.sh`、`bash scripts/test-claude-code-adapter.sh` 結束碼都是 0。
- **獨立紅燈**：`git archive deadc1c` 解到 scratchpad，換上 HEAD 的 `scripts/test-http-api.sh`，在那份樹上建 `dist` 後執行，結束碼 1，既有段落全過，停在 `✗ SCN-001: http://{LAN_IP}:{port}/v1/health 應連線被拒（curl 結束碼 7），實際結束碼 0`，與實作者記錄的外迴圈紅燈相同。新段落確實抓得到改動前的行為，不是假綠燈。結束後以 `pgrep`／`ss` 確認沒有殘留行程。

| 編號 | reviewer 的查核 | 結論 |
| --- | --- | --- |
| SCN-001 | `test-http-api.sh` 段落實跑綠：`ss` 只有 `127.0.0.1:P`，127.0.0.1 回 200，LAN_IP 被拒（curl 7），啟動訊息含 `http://127.0.0.1:P`，stderr 沒有警告；在 deadc1c 上同段落為紅。另手動啟動 HEAD 的 `serve --json`，輸出 `{"ok":true,"step":"serve","port":…,"host":"127.0.0.1"}`，`ss` 只有 `127.0.0.1:{port}` | 通過 |
| SCN-002 | 段落實跑綠（`setup --serve --json` 只聽 127.0.0.1、LAN_IP 被拒、serve 步驟 `host=127.0.0.1`）；`test-service-manager.sh` 綠。讀碼確認 `service-manager-driver.mts:70-71,114-115` 錨定 ExecStart 整行與 ProgramArguments 結尾，`src/cli/service-manager.ts:83` 的指令沒有改 | 通過 |
| SCN-003 | reviewer 自己在 bwrap 綁入的 hosts（只影響 bwrap 內的行程）重驗。(a) `::1 localhost` 在前：`getent` 依序回 `::1`、`127.0.0.1`；對 HEAD 以預設位址起的 serve，curl 回 200（remote 127.0.0.1）、HEAD 原始碼的 `MemoriaClient('http://localhost:P').health()` 成功、`memoria adapter claude-code --server http://localhost:P` 的輸出帶出種子決策。(b) 只有 `::1`：SDK 失敗 `ECONNREFUSED`、adapter 沒有帶出種子，與已知限制相符。第二個 Then 由協調者的全套 E2E（35 支全綠）與 reviewer 重跑的 `test-claude-code-adapter` 支持；`git diff main..HEAD -- scripts` 只有 `test-http-api.sh`（原有 `SERVER_URL=http://localhost` 未動）與 `service-manager-driver.mts` | 通過（限制：僅 Linux glibc、Node 22.20.0，見下） |
| SCN-004 | 段落實跑綠：`0.0.0.0:P`，LAN_IP 與 127.0.0.1 都回 200 | 通過 |
| SCN-005 | 單元測試五列（字面值期望）全綠；端到端四列（空字串、環境變數、旗標兩個方向）綠；「未設定」列由 SCN-001 涵蓋 | 通過 |
| SCN-006 | 段落實跑綠：`MEMORIA_HOST=0.0.0.0` 下 `setup --serve --json` 監聽 `0.0.0.0`，LAN_IP 回 200 | 通過 |
| SCN-007 | 段落實跑綠：127.0.0.1、`::1`、0.0.0.0 三種的人類可讀訊息（`http://[::1]:P` 有方括號）、`--json` 每行可 `JSON.parse` 且 `host` 正確、只有 0.0.0.0 在 stderr 有警告；`setup --serve` 的 JSON（SCN-006 那次）與人類可讀（`MEMORIA_HOST=::1`）都寫出實際位址 | 通過 |
| SCN-008 | 段落實跑綠：三列結束碼 1、stderr 含值、來源與原因，port 沒有監聽。讀碼確認 `resolveServeHost` 在 `listen` 之前拋出（`src/server.ts:594`），`EADDRNOTAVAIL` 改寫在 `:613`。限制「只在行程結束後檢查 port」已由實作者揭露，程式路徑支持這個結論 | 通過 |
| SCN-009 | 段落實跑綠：`--ui --host 0.0.0.0` 結束碼 1，stderr 含 `--ui`、`127.0.0.1`、`--host`，port 沒有監聽；`MEMORIA_HOST=0.0.0.0` 時 `--ui` 只聽 `127.0.0.1:P`、LAN_IP 被拒、`/ui/` 200、錯誤的 Host 與 Origin 都回 403；`test-ui-http.sh` 綠 | 通過 |
| SCN-010 | 讀過八個常青文件的 diff：OPERATIONS「HTTP server exposure」不再寫 `localhost (default)`，有預設、優先順序、只收 IP 字面值、警告、無認證風險、容器設定與 `::1` 已知限制（含 `autoSelectFamily` 與兩種替代做法）；CLI 中英文、API 中英文、AGENTS.md HTTP API 段、INSTALL Container 段都有預設與 `MEMORIA_HOST`；CHANGELOG `[Unreleased]` 第一列為粗體 Breaking，Compatibility and upgrade 寫明 `MEMORIA_HOST=0.0.0.0` 並只用代稱。中英文逐句對照一致。文件寫到的 `adapter --server`、`MEMORIA_SERVER_URL`、`new MemoriaClient(url)` 都對照過原始碼（`src/cli/commands/adapter.ts:57,69`、`src/sdk.ts:41-42`）。`release:docs-check` 由協調者的 static 段與實作者步驟 5 證據支持，reviewer 沒有重跑 | 通過 |

紅綠重構證據：步驟 2 有單元測試紅燈（13 個 fail 12，失敗原因是行為不符而不是 import 錯誤）、綠燈、重構後綠燈；步驟 3 有外迴圈紅燈（reviewer 已獨立重現）、綠燈、mutation（改回不帶 host 後 SCN-001 失敗）、code-simplify no-op。單元測試的期望值都是字面值，沒有同義反覆。SCN-002 的 service 斷言是 characterization，實作者另以注入 `--host` 證明 regex 抓得到；reviewer 讀碼確認 regex 錨定 `$`／`</array>`，判斷成立。

### 相關失敗面

| 輸入／狀態 | 預期 | 覆蓋 | 判定 |
| --- | --- | --- | --- |
| `--host ""`、`MEMORIA_HOST=" "`、`"127.0.0.1 "`、`127.1`、`0x7f000001` | 拒絕並指出值與來源 | reviewer 以 tsx 直接呼叫 `resolveServeHost`：五者都拋出「不是 IP 位址」，訊息帶引號包住的原值與來源 | 正確 |
| `MEMORIA_HOST=""`（compose 留空） | 視同未設定 | 單元測試與 E2E | 正確 |
| `--ui` 加 `--host ""` | 拒絕 | reviewer 實測拋出 `--ui 只監聽 127.0.0.1…` | 正確 |
| `--ui` 且 `MEMORIA_HOST=garbage` | 忽略，127.0.0.1 | reviewer 實測回 `{host:"127.0.0.1",source:"default"}` | 正確 |
| `::`、`::ffff:192.168.1.1`、`fe80::1%lo` | 非 loopback，要警告 | reviewer 實測 `isLoopbackHost` 都是 false，`nonLoopbackWarning('::')` 有警告 | 正確 |
| `127.255.255.255`、`::ffff:127.0.0.1`、`::ffff:7f00:1`、`0:0:0:0:0:0:0:1` | loopback，不警告 | reviewer 實測都是 true；`128.0.0.1` 為 false | 正確（單元測試未涵蓋 IPv4 對應寫法，見 NICE） |
| 不存在的位址（`192.0.2.1`） | 結束碼 1、指名位址 | E2E 綠 | 正確；`net.ipv4.ip_nonlocal_bind=1` 的主機上會綁定成功，這種主機設定不在範圍內 |
| `setup --serve` 搭配不合法的 `MEMORIA_HOST` | 結束碼 1 | reviewer 實測結束碼 1，但前面的步驟已執行、JSON 沒有 serve 失敗行 | 可接受（NICE） |
| 其他 `startServer` 呼叫者 | 不受影響 | GitNexus impact（索引 `Memoria`，主工作區 deadc1c）：upstream LOW，直接呼叫者 `registerSetupCommand`、`registerServeCommand`、`scripts/ui-http-driver.mts`；`ui-http-driver.mts:79` 的一般模式改以 127.0.0.1 監聽，它本來就連 `127.0.0.1`（`:14`），`test-ui-http.sh` 綠。`package.json` 沒有 `exports`，只發佈 CLI bundle，沒有外部程式呼叫 `startServer` | 不受影響 |
| `--json` 輸出新增 `host` | 只增欄位 | `scripts/check-installed-ui.mjs` 只讀 `port`；`test-npm-install` 在協調者的 E2E 中綠 | 相容 |
| 下游容器部署（`downstream-http-sidecar`） | 升級時要設 `MEMORIA_HOST` | CHANGELOG、OPERATIONS、INSTALL 都有寫；版控內只用代稱 | 文件充分；實際下游設定不在本 repo，沒有驗 |

### 需求、架構、安全、品質

- **需求**：實作與 TBD-1～TBD-4、TBD-6 的定案一致（優先順序、空字串、只收 IP 字面值、`--ui` 拒絕旗標且忽略環境變數、`EADDRNOTAVAIL` 改寫、service 與 Dockerfile 不改、不加 `setup --host`）。SDK、adapter 的預設 base URL 沒有改，符合 TBD-5。
- **架構**：變更只在 `src/server.ts` 與兩個命令檔，沒有碰 `src/core/`、`src/ui/router.ts`、schema；位址在 `startServer` 內解析，與 port 的做法一致，讓 `setup --serve` 不必另外處理。沒有新增依賴（只用 `node:net` 的 `isIP`、`BlockList`）。
- **安全**：預設位址從所有介面縮到 `127.0.0.1`，不接受主機名稱，所以 DNS 決定不了監聽位址；`--ui` 的 Host／Origin 防護不變，而且不會被容器的環境變數帶出 loopback；非 loopback 時一律在 stderr 警告，`--json` 的 stdout 維持純 JSON。殘餘風險：本機瀏覽器的跨來源寫入與 DNS rebinding 讀取，由 issue-51 追蹤（TBD-8）。
- **品質（含跨 Task 重複與過度設計）**：以 code-simplify 的標準看整份 diff。`serve.ts` 與 `setup.ts` 各兩行的「取警告、印到 stderr」是同一件事的兩個呼叫點，邏輯集中在 `nonLoopbackWarning`，沒有分歧。`stepLog` 加 `humanDetail` 參數只影響人類可讀輸出，移除原本寫死 `http://127.0.0.1` 的分支，沒有其他步驟依賴那個分支。`hostSourceLabel` 的 `'預設值'` 分支只在預設位址 `EADDRNOTAVAIL` 時用到，實務上碰不到但無害。沒有過度設計。
- **公開 repo 規則**：BASE..HEAD 的 diff 與 8 個提交訊息都沒有本機家目錄路徑、真實下游專案名稱、`Co-Authored-By` 或 AI 署名；下游只以 `downstream-http-sidecar` 出現。提交格式都是 `docs(issue-50)`／`feat(issue-50)`。

### 豁免、待確認與限制

- 豁免：無。
- 待確認事項：TBD-5、TBD-8 為「不影響本次交付」，理由與證據都查過，維持原狀態；其餘已解決。
- reviewer 沒有驗到的：
  - CI（`ubuntu-latest`）沒有跑，本輪不推送（見 SHOULD FIX）。
  - macOS、Node 24、systemd-resolved 或 DNS 回應 `localhost` 的解析路徑都沒有測。codex 與 antigravity adapter 沒有在 `::1` 在前的環境逐一測，它們共用 SDK 的 `fetch`。
  - macOS／BSD 的 `SO_REUSEADDR` 語意允許「較具體的位址」與他人的萬用位址綁同一個 port。升級期間舊版（`*:3917`）與新版（`127.0.0.1:3917`）可能同時起來，而不是像 Linux 那樣回 `EADDRINUSE`。這是推論，沒有實測。
  - 沒有實際建置 Docker 映像驗 INSTALL 的容器範例；沒有讀下游部署的設定。
  - `release:docs-check`、`release:package` 加 `test-no-clone-install` 沒有重跑，沿用實作者步驟 4、5 與協調者 static 段的結果。
  - 程式 E2E 全套由協調者以 95beb98 的 `dist` 跑（35 支全綠）。reviewer 只在 HEAD 重跑 `test-http-api`、`test-ui-http`、`test-service-manager`、`test-claude-code-adapter` 與單元測試。

## 流程判定
PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
