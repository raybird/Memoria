# 審查報告

- 範圍：完整交付範圍（issue-55，`git diff BASE HEAD`，15 個檔案）
- 風險：Medium（依 README；`release.yml` 要到正式發版才會真正執行）
- TARGET：main
- Reviewed BASE SHA：df7f677f4b7cd7675ecfd00ebd84ec35409ce4d4
- Reviewed HEAD SHA：15eddab89fec5149886c030e519e9ec86416f5f1
- Reviewed patch-id：0438a84ed262f8a066a35410341da8c33c1ef17f（`git patch-id --stable` 重算相符）
- 獨立 reviewer：Claude subagent（Opus 5.6），沒有參與實作
- 審查日期：2026-12-30

## 問題與風險

### MUST FIX

無。

### SHOULD FIX

**S-1（`需決策`）SCN-004 的 macOS 部分在合併前就驗得到，計畫卻寫成合併後才觀察**

- 位置：`docs/issues/issue-55/implementation-plan.md:60-61`（步驟 5「窗口一」）；觸發條件見 `.github/workflows/ci.yml:3-7`。
- 事實：`ci.yml` 除了推送 `main`，也在 `pull_request` 觸發，所以開 PR 就會跑新的 `release-macos` 工作。本 repo 有兩次先例：issue-46（草稿 PR #2）與 issue-48（草稿 PR #3），都是使用者同意後「只用來跑 CI，不從 PR 合併」。
- 影響：`docs/AGENTS.md`「有特殊意義的狀態值」規定等待狀態不能遮蔽當下可完成的驗證。直接合併的話，`release-macos` 第一次執行就在 `main` 上，寫錯會讓 `main` 的 CI 變紅。它不影響發版，也不影響已發布的版本，而且本次以 bash 3.2 與 bsdtar 模擬通過，所以不列 MUST FIX。
- 待決問題：合併前要不要先在 GitHub 上跑一次？
  - 做法 A（建議）：推送分支、開草稿 PR 只跑 CI，看 `release` 與 `release-macos` 的結果，再照原方式 fast-forward 合併。這同時驗到 artifact 在兩個工作之間的實際傳遞，`release.yml` 用的是同一組設定。代價是分支會公開，macOS 機器不足時可能要重跑。
  - 做法 B：維持合併後觀察，接受 `main` 可能先紅一次。

### NICE TO HAVE

**N-1 安裝測試不再有「成功安裝到新目錄」的情況**

- 位置：`scripts/test-no-clone-install.sh:66-71`
- 第一次安裝之前就先在安裝目錄放了 `node_modules` 與 `pnpm-lock.yaml`，之後沒有另一次成功的新目錄安裝，而 SCN-003 的前提是「安裝到一個新目錄」。實測把 `install.sh:210` 的 `"$INSTALL_DIR"` 從 `mkdir -p` 拿掉，兩支測試仍全過，但安裝到多層的新目錄會失敗（rc=1）。舊版測試的上層目錄本來就存在，在 GNU `cp` 下同樣抓不到這個錯誤，所以這是覆蓋缺口，不是假綠燈。
- 本次手動安裝到新目錄成功，目前的行為正確。
- 建議：先安裝到還不存在的多層目錄，再放入兩個舊檔、安裝第二次來驗清理。

**N-2 手動發版的備援指令仍用萬用字元**

- 位置：`RELEASE.md:171`（Manual Fallback）
- `dist/release/*.tar.gz` 會把本機累積的舊安裝包一起上傳；維護者的 `dist/release/` 目前有 56 個 `.tar.gz`。這個問題變更前就有，但現在每版只有一個檔案，可以直接寫明檔名，也才符合「Release 恰有 3 個檔案」。
- 建議：改成 `dist/release/memoria-vX.Y.Z.tar.gz dist/release/memoria-vX.Y.Z.tar.gz.sha256 install.sh`。

## 已查核維度

### 驗收與證據

「重跑」指本次審查自己執行，全部在暫存目錄的 clone、獨立的 `HOME`，並清掉 `LIBSQL_URL`、`MEMORIA_*`。

| 驗收 | 結論 | 本次的證據 |
|------|------|-----------|
| SCN-001 | 通過 | 解析 `release.yml`：只有 `validate`、`publish`，都在 `ubuntu-latest`；重跑 dry-run `ok`，打包一次、安裝測試在上傳之前，`gh release create` 只帶 3 個檔案 |
| SCN-002 | 通過 | 重跑 `release:package`：343,343 bytes，沒有 `node_modules` 與 `pnpm-lock.yaml`，交付一致性檢查通過。與正式 v3.2.0 安裝包相比，`node_modules` 以外只少了 `pnpm-lock.yaml`，`cli.mjs` 雜湊相同 |
| SCN-003 | 通過 | 重跑 `test-no-clone-install.sh`，rc=0；另外手動裝到新目錄（路徑含空白）成功。見 N-1 |
| SCN-004 | 尚未在真正的 macOS 驗證 | 模擬：bash 3.2.57、bsdtar、沒有 pnpm 與 `node_modules`、離線，用 Linux 打包的檔案跑兩支測試，rc=0。CI 與發版是不同的 workflow，`release.sh` 也不檢查 CI，所以失敗不會擋發版。見 S-1 |
| SCN-005 | 通過 | 重跑 `test-installer-platform.sh`，含清單外的 `sunos-x64` |
| SCN-006 | 通過 | 標準輸出只有網址，說明在標準錯誤，rc=0 |
| SCN-007 | 通過 | 用正式 v3.2.0 的 `install.sh` 與安裝包安裝、寫入記憶，再以新版升級：兩個舊檔消失，記憶召回得到；使用者自己裝在 `skills/memoria-vector/node_modules` 的依賴保留 |
| SCN-008 | 通過 | 對真正的 GitHub 指定 3.2.0 與 3.1.0：rc=1、有說明，原本的安裝仍可執行；3.1.0 那次另確認記憶仍召回得到 |
| SCN-009 | 通過 | 重跑 bad-tag、no-changelog、missing-file、broken-install：都在發布之前以非 0 結束，沒有任何發布呼叫 |
| SCN-010 | 等待下一次發版 | 只能在正式發版時觀察，計畫已列窗口、判準與反向檢查，處理合理 |

- 規格：核准 commit 868ab53 之後，README 只改了 `**核准 commit**` 與 `**狀態**`，10 個 Scenario 沒有變動，原核准有效。步驟 5 的合併後觀察在核准時的計畫裡就有。
- 紅燈重現：新測試對 BASE 的 `install.sh` 與打包腳本執行，三個失敗訊息與計畫記錄一致。
- 變異檢查（自選）：保留舊 `node_modules`、下載失敗卻回 0、下載前先刪檔、安裝包帶入 `node_modules`，都被擋下；唯一沒被抓到的是 N-1。

### workflow 在 GitHub 上的行為

- Artifact 路徑：兩個 glob 的共同上層是 `dist/release`，以 `name` 下載單一 artifact 會直接解到 `path`，所以檔案回到 `dist/release/`，與 `publish` 的 glob 和測試的預設路徑相符（對照 upload-artifact v7、download-artifact v8 的說明文件）。
- 只重跑失敗的工作：v3.2.0 的 Release run 第 3 次執行時，`publish` 用到第 1 次執行上傳的 Linux 安裝包，證明跨次下載可行。
- 權限：`contents: write` 與 `id-token: write` 仍只在 `publish`；repo 預設權限為唯讀。npm 發布步驟與 workflow 檔名沒變，trusted publisher 的綁定不受影響。
- 下一版的情況：在暫存 clone 執行 `bump-version.mjs minor` 再跑 dry-run，產出並上傳的都是 `memoria-v3.3.0.tar.gz`；`install.sh` 與 `INSTALL.md` 裡「3.2.0 與更早」的說明沒有被改到。
- `verify_shipped`：以 `gh` 替身執行，抓的是新檔名，rc=0。

### install.sh 的錯誤處理

| 情況 | 結果 |
|------|------|
| 本地檔案不存在 | rc=1，`artifact not found`（函式內的 `exit` 不受 `if !` 影響） |
| 自訂網址下載失敗 | rc=1，不會印 3.2.0 的說明 |
| 沒有 curl | rc=1，說明需要 curl |
| checksum 檔下載失敗 | 警告後繼續安裝，與變更前相同 |
| 安裝包不完整 | rc=2，原本的安裝仍可執行 |
| 舊 `install.sh` 配新安裝包 | 停在缺少 `node_modules`，原本的安裝不受影響，與 `INSTALL.md` 的疑難排解一致 |

### 需求、架構、安全、品質

- 範圍：`src/`、`skills/`、`package.json`、`pnpm-lock.yaml` 沒有變更。npm 套件 33 個檔案，與 BASE 相比只有 `CHANGELOG.md` 大小不同，`dist/cli.mjs` 雜湊相同。
- 測試強度：拿掉的「拒絕其他平台」與 SCN-005 牴觸，應該拿掉；`better-sqlite3` 的檢查換成範圍更大的 `node_modules` 檢查。沒有發現假綠燈。
- 遺漏的引用：搜尋平台名稱與 `MEMORIA_RELEASE_PLATFORM`，常青文件只剩歷史紀錄。
- 中間狀態：合併後到下一版之前，`main` 的 `INSTALL.md:170` 以 `memoria-v3.2.0.tar.gz` 為例，但 v3.2.0 的 Release 沒有這個檔案。同一節的第 176 行已說明 3.2.0 是分平台的安裝包，`install.sh` 也會提示，下次 bump 會自動換掉版本號，所以不列為發現。
- 文件數字：v3.2.0 安裝包 887 個檔案、linux-x64 與 darwin-arm64 只有 2 個不同、沒有原生程式、發版 43 分鐘，都查證相符。
- 重複與過度設計：沒有需要處理的項目。型別檢查、文件檢查、單元測試 168 項通過；提交訊息沒有 AI 署名。

### 限制

- 沒有在真正的 macOS、macOS Intel 或 Linux arm64 執行。模擬用的是 Alpine 與 Node 26，`cp`、`grep` 等工具是 busybox，不是 macOS 內建的版本。
- 沒有觸發任何 GitHub workflow，新設定的 artifact 傳遞只有文件與 v3.2.0 的紀錄佐證。
- 沒有驗證「重跑全部工作」時同名 artifact 能否再次上傳；變更前也用固定名稱，不是本次引入。
- 沒有重跑全部 36 支 `scripts/test-*.sh`，只跑了安裝相關與 `release.yml` 會執行的部分。本機沒有 shellcheck 與 actionlint。

## 流程判定

PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。

給協調者：

- 本報告要存成 `docs/issues/issue-55/review-15eddab.md` 並更新 `## 現況` 的 `**現行 review**`，判定才算持久化。
- 修正 S-1、N-1、N-2 的計畫、測試或 `RELEASE.md` 都屬凍結內容，改了要增量覆審。S-1 選做法 A 時只跑 CI、不改檔案，PASS 可以沿用。
- 合併時 SCN-010 仍待觀察，README 的狀態應為 `等待外部驗收窗`，不能寫 `已完成`。
