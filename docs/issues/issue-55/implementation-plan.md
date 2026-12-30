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

1. 📝 **打包與安裝改成通用安裝包** — 驗收：SCN-002、SCN-003、SCN-005～SCN-008；相依：全部 Scenario 核准
   - 產出：`package-release-artifacts.sh`、`install.sh`、`test-installer-platform.sh`、`test-no-clone-install.sh`
   - 完成判準：先改測試取得紅燈（網址仍帶平台、安裝包含 `node_modules`、`--platform` 沒有說明、下載失敗沒有說明），再改實作到全綠；用真正的 v3.2.0 安裝包做一次升級；`bash -n` 通過
2. 📝 **發版與 CI 流程** — 驗收：SCN-001、SCN-004、SCN-009；相依：步驟 1
   - 產出：`release.yml`、`ci.yml`、`release.sh`
   - 完成判準：README「首要驗證」的正常情況與四種問題都符合；`verify_shipped` 用替身確認抓的是新檔名；兩個 workflow 的 YAML 可解析，且 `release.yml` 沒有 macOS 機器
3. 📝 **文件** — 驗收：SCN-001、SCN-002、SCN-005～SCN-008 的說明；相依：步驟 1、2
   - 產出：`docs/INSTALL.md`、`RELEASE.md`、`docs/HANDOVER.md` §8、`AGENTS.md` 的 CI 與測試清單、`CHANGELOG.md` `[Unreleased]`（含舊檔名不再提供的相容說明）
   - 完成判準：搜尋四個平台名稱，常青文件裡沒有把它寫成現行做法的地方；`pnpm run release:docs-check` 通過
4. 📝 **全套檢查與獨立審查** — 驗收：全部；相依：步驟 1～3
   - 完成判準：`AGENTS.md`「CI Parity Checklist」在本機全部通過；獨立審查 PASS
5. 📝 **合併後觀察** — 驗收：SCN-004、SCN-010；相依：步驟 4 與合併
   - 窗口一：推送到 `main` 後的 CI，看 macOS 安裝工作的結果。分不到機器時重跑該工作，不算失敗也不算通過
   - 窗口二：下一次發版，看 Release 的檔案清單、npm 版本，並用 Release 上的 `install.sh` 安裝一次
   - 完成判準：兩個窗口都有實際的執行連結與結果

## 測試策略

| 驗收 | 層級 |
|------|------|
| SCN-002、SCN-003、SCN-007、SCN-008 | `test-no-clone-install.sh`（實際打包並安裝）；SCN-007 另用真正的 v3.2.0 安裝包手動做一次 |
| SCN-005、SCN-006 | `test-installer-platform.sh`；清單外的平台用假的 `node` 模擬，做法同既有的 Node 版本測試 |
| SCN-001、SCN-009 | 依序執行 `release.yml` 的命令，`gh` 與 `npm publish` 用替身；另以讀取 workflow 內容的方式檢查機器與上傳清單 |
| SCN-004、SCN-010 | GitHub 上的實際執行結果 |

SCN-010 的反向檢查：Release 若多出或少了檔案，檔案清單會和預期的 3 個不同；npm 以帶版本的查詢確認，不看 `latest`。

## 檢查清單

- [ ] 全部 Scenario 已核准，核准紀錄已更新
- [ ] 改動前後都有實際的命令與結果
- [ ] 本機測試時清掉 `MEMORIA_HOME`、`LIBSQL_URL`、`MEMORIA_EMBED_PROVIDER`、`MEMORIA_VECTOR_TIMEOUT_MS`（地雷 M-4）
- [ ] npm 套件的檔案清單與變更前相同
- [ ] 版控文件沒有外部專案名稱與記憶原文
