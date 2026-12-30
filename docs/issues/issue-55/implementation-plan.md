# Issue 55 實作計畫

風險與首要驗證見 [README](./README.md#風險與首要驗證)。

## 設計方案

- **打包（`package-release-artifacts.sh`）**：檔名與最上層目錄改成 `memoria-v{版本}`。移除 `MEMORIA_RELEASE_PLATFORM`、平台清單與「平台要和機器相同」的檢查，移除 `pnpm install --prod` 與複製 `pnpm-lock.yaml`，安裝包裡的 `package.json` 不再列 `dependencies`。原本針對 `better-sqlite3` 的檢查放寬成整個 `node_modules` 都不可出現。BSD tar 的分支保留，維護者可能在 macOS 上執行 `release.sh`。
- **安裝（`install.sh`）**：網址固定為 `memoria-v{版本}.tar.gz`，移除平台清單與偵測。`--platform` 仍接受一個值，只在標準錯誤印一行說明。必要檔案清單拿掉 `node_modules`；安裝前清理舊檔的清單保留 `node_modules` 與 `pnpm-lock.yaml`，升級才會清掉舊檔。下載失敗時補一段說明再以非 0 結束。
- **發版（`release.yml`）**：移除 `artifacts` 工作。`validate` 在既有測試之後執行 `release:package` 與 `test-no-clone-install.sh`，再上傳安裝包給 `publish`。兩個工作分開保留，因為只有 `publish` 需要寫入 Release 與發布 npm 的權限。`publish` 的步驟不變。
- **CI（`ci.yml`）**：`release` 工作改用新檔名上傳。新增一個 macOS 工作，下載同一份安裝包，用 `test-no-clone-install.sh {路徑}` 測試。這支測試只用 Node 內建模組，不需要安裝依賴。
- **發版後檢查（`release.sh`）**：`verify_shipped` 改抓 `memoria-{tag}.tar.gz`，其他檢查與訊息不變。
- **測試腳本名稱不改**：`test-installer-platform.sh` 仍負責檢查網址與 `--platform`，改名要連動多處清單，沒有實益。

## 使用方式對照

| 情境 | 變更前 | 變更後 |
|------|--------|--------|
| 用 `install.sh` 安裝 | `bash install.sh --version {版本}` | 相同 |
| 手動下載安裝包 | 先依作業系統與 CPU 選檔案 | 只有一個檔案 |
| 用新的 `install.sh` 安裝 3.2.0 | 可以 | 改用 3.2.0 release 附的 `install.sh` |
| 用舊的 `install.sh` 安裝新版本 | 可以 | 404，改用新版附的 `install.sh` |

## 實作步驟

1. ✅ **打包與安裝改成通用安裝包** — 驗收：SCN-002、SCN-003、SCN-005～SCN-008；相依：全部 Scenario 核准
   - 產出：`package-release-artifacts.sh`、`install.sh`、`test-installer-platform.sh`、`test-no-clone-install.sh`
   - 完成判準：先改測試取得紅燈（網址仍帶平台、安裝包含 `node_modules`、`--platform` 沒有說明、下載失敗沒有說明），再改實作到全綠；用真正的 v3.2.0 安裝包做一次升級；`bash -n` 通過
   - 證據（2026-12-30，實作提交 `616df62`）：
     - 紅燈（只改測試）：`test-installer-platform.sh` rc=1，`URL mismatch on linux-x64 … expected …/memoria-v3.2.0.tar.gz, got …/memoria-linux-x64-v3.2.0.tar.gz`；`test-no-clone-install.sh` rc=1，找不到新檔名的安裝包；改用當時腳本打包的檔案，rc=1，`Install dir should not contain node_modules`。實作前以同樣的方式確認過，下載失敗時只有 curl 的 404，沒有說明。
     - 綠燈（實作後）：兩支測試 rc=0。安裝包 343,343 bytes，沒有 `node_modules` 與 `pnpm-lock.yaml`，交付一致性檢查通過。
     - SCN-007：用 v3.2.0 release 的 `install.sh` 與安裝包裝好並寫入一則記憶，再以新的 `install.sh` 裝到同一個目錄，`node_modules`、`pnpm-lock.yaml` 消失，記憶仍召回得到。
     - SCN-008：對真正的 GitHub 執行 `install.sh --version 3.2.0`，rc=1，印出 curl 的 404 與 `v3.2.0 and earlier: use the install.sh attached to that release`，原本的安裝仍可執行與召回。
     - 變異檢查：11 個刻意的錯誤（網址帶平台、沒有說明、說明印到標準輸出、拒絕其他平台、保留舊的 `node_modules` 或 lockfile、404 沒有說明、下載前先刪檔、下載失敗卻回 0、安裝包或語意召回 helper 帶入 `node_modules`）全部被測試或打包腳本擋下，還原後都是 rc=0。
     - 審查後補強（TBD-6）：安裝測試先裝到全新的兩層目錄，再放入舊檔安裝第二次。把 `install.sh` 建立安裝目錄的部分拿掉，舊測試 rc=0，新測試 rc=1；保留舊的 `node_modules` 或 lockfile 仍各自被擋下；還原後 rc=0。
     - GitNexus：shell 與 workflow 不在索引內；`detect_changes` 風險 low，沒有受影響的流程。
     - 精煉：打包腳本對根目錄與 helper 的兩個 `node_modules` 檢查合併成一個；installer 不再使用的兩個變數一併移除。
2. ✅ **發版與 CI 流程** — 驗收：SCN-001、SCN-004、SCN-009；相依：步驟 1
   - 產出：`release.yml`、`ci.yml`、`release.sh`
   - 完成判準：README「首要驗證」的正常情況與四種問題都符合；`verify_shipped` 用替身確認抓的是新檔名；兩個 workflow 的 YAML 可解析，且 `release.yml` 沒有 macOS 機器
   - 證據（2026-12-30）：[dry-run-release.py](./probe/dry-run-release.py) 在乾淨副本依序執行 `release.yml` 每個步驟的命令，`gh`、`npm publish`、`npm install -g npm@12` 換成只記錄參數的替身。以 `616df62` 執行（broken-install 與 rerun 以只多了文件的 `0a0cdb7` 執行）：

     | 情況 | 停在哪一步 | 發布動作 |
     |------|------------|----------|
     | ok | 全部通過 | `gh release create` 帶 `memoria-v3.2.0.tar.gz`、它的 `.sha256`、`install.sh`，之後才是 `npm publish` |
     | bad-tag | 檢查 tag 與版本 | 沒有 |
     | no-changelog | 文件檢查 | 沒有 |
     | missing-file | 打包（交付一致性檢查） | 沒有 |
     | broken-install | 安裝測試 | 沒有 |
     | rerun | 全部通過 | 改走 `gh release upload --clobber`（同樣 3 個檔案）與 `gh release edit`，之後才是 `npm publish` |

     `verify_shipped` 用替身執行：抓的是 `memoria-v3.2.0.tar.gz`，一致性檢查通過，rc=0。
     `release.yml` 只剩 `validate`、`publish` 兩個工作，都在 `ubuntu-latest`；`contents: write` 與 `id-token: write` 仍只給 `publish`。
     限制：替身不涵蓋 GitHub 的工作相依、artifact 傳遞與權限，由 SCN-010 觀察。
3. ✅ **文件** — 驗收：SCN-001、SCN-002、SCN-005～SCN-008 的說明；相依：步驟 1、2
   - 產出：`docs/INSTALL.md`、`RELEASE.md`、`docs/HANDOVER.md` §8、`AGENTS.md` 的 CI 與測試清單、`CHANGELOG.md` `[Unreleased]`（含舊檔名不再提供的相容說明）
   - 完成判準：搜尋四個平台名稱，常青文件裡沒有把它寫成現行做法的地方；`pnpm run release:docs-check` 通過
   - 證據（2026-12-30）：搜尋結果只剩 `docs/HANDOVER.md`、`docs/HANDOVER-improvements.md` 的歷史紀錄與測試腳本的測試資料；`release:docs-check` 通過。在副本執行 `bump-version.mjs minor`，`docs/INSTALL.md` 的命令換成新版本，「3.2.0 與更早」的說明沒有被改到。
4. ✅ **全套檢查** — 驗收：全部；相依：步驟 1～3
   - 完成判準：`AGENTS.md`「CI Parity Checklist」在本機全部通過
   - 證據（2026-12-30）：build、型別檢查、單元測試 168 項、文件檢查、技能同步、shell 語法與 36 支 `scripts/test-*.sh` 全部通過。npm 套件的 33 個檔案與大小和 `main` 相同（`CHANGELOG.md` 除外）；`src/`、`skills/`、`package.json`、`pnpm-lock.yaml` 沒有變更。
5. ✅ **合併前在 GitHub 上驗證 macOS** — 驗收：SCN-004；相依：步驟 1～4 與審查通過
   - 做法：推送分支並開草稿 PR，只用來跑 CI，不從 PR 合併，結束後關閉
   - 完成判準：CI 的 `release` 與 `release-macos` 都通過，且 `release-macos` 用的是 `release` 上傳的安裝包。分不到機器時重跑該工作，不算失敗也不算通過
   - 證據（2026-12-30，草稿 PR #24，提交 `616ecd6`）：[CI run 52675191042](https://github.com/raybird/Memoria/actions/runs/52675191042) 第 2 次執行，11 個工作全部成功。`release-macos` 在 `macos-26-arm64`、Node 22.24.0 執行，`test-no-clone-install.sh` 走完安裝、升級清理、下載失敗、`setup --serve`、寫入、召回與本機 UI。它下載的 artifact 與 `release` 工作上傳的 SHA-256 相同（`3fe3d12e…4134`）。第 1 次執行時 `release-macos` 排隊 15 分鐘沒分到機器而被取消，其餘 10 個成功。
6. ⏳ **下一次發版的觀察** — 驗收：SCN-010；相依：合併
   - 窗口：下一次發版。看 Release 的檔案清單、npm 版本，並用 Release 上的 `install.sh` 安裝一次
   - 完成判準：有實際的執行連結與結果

步驟 6 的結果記在 README「現況」與本檔。

## 測試策略

| 驗收 | 層級 |
|------|------|
| SCN-002、SCN-003、SCN-007、SCN-008 | `test-no-clone-install.sh`（實際打包並安裝）；SCN-007 另用真正的 v3.2.0 安裝包手動做一次 |
| SCN-005、SCN-006 | `test-installer-platform.sh`；清單外的平台用假的 `node` 模擬，做法同既有的 Node 版本測試 |
| SCN-001、SCN-009 | 依序執行 `release.yml` 的命令，`gh` 與 `npm publish` 用替身；另以讀取 workflow 內容的方式檢查機器與上傳清單 |
| SCN-004、SCN-010 | GitHub 上的實際執行結果 |

SCN-010 的反向檢查：Release 若多出或少了檔案，檔案清單會和預期的 3 個不同；npm 以帶版本的查詢確認，不看 `latest`。

## 檢查清單

- [x] 全部 Scenario 已核准，核准紀錄已更新
- [x] 改動前後都有實際的命令與結果
- [x] 本機測試時清掉 `MEMORIA_HOME`、`LIBSQL_URL`、`MEMORIA_EMBED_PROVIDER`、`MEMORIA_VECTOR_TIMEOUT_MS`（地雷 M-4）
- [x] npm 套件的檔案清單與變更前相同
- [x] 版控文件沒有外部專案名稱與記憶原文
