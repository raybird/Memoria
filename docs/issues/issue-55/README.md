# Issue 55 - 簡化發版流程：四個平台安裝包改成一個通用安裝包，發版不再等 macOS 機器

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

每次發版會在四種機器（Linux、macOS 各 x64 與 arm64）各打包一次。這個設計來自 v1.20.0：當時的 `better-sqlite3` 是編譯過的原生模組，每個平台的檔案不同，要在對應的機器上打包和實測。v2.0.0（issue-46）改用 Node 內建的 `node:sqlite` 後，原因已經消失，發版流程沒有跟著改。

2026-12-30 查證的現況：

| 項目 | 結果 |
|------|------|
| v3.2.0 四個安裝包的內容 | 各 887 個檔案，只有 2 個不同（`node_modules/.modules.yaml` 與 `.pnpm-workspace-state-v1.json`，差別是時間與暫存路徑），沒有原生程式 |
| 跨平台執行 | macOS arm64 的安裝包在 Linux x64 上，`init`、`remember`、`recall` 都正常 |
| 下載次數 | 多數版本的 macOS 安裝包各 1 次；npm 近一個月 2,296 次（含自動下載） |
| v3.2.0 發版時間 | Linux 打包在開始後約 1 分鐘完成，整個流程 43 分鐘，因為 GitHub 的 macOS 機器不足，重跑了兩次 |
| 安裝包裡的 `node_modules` | 用不到，`commander` 與 `zod` 已打包進 `cli.mjs`。在暫存副本拿掉後，`test-no-clone-install.sh` 全部通過，安裝包從 1.45 MB 降到 343 KB |

本 issue 做四件事：

1. 只在 Linux 打包一次，產出通用安裝包 `memoria-v{版本}.tar.gz`。
2. macOS 的安裝測試移到平常的 CI，直接測 Linux 打包出來的那一份。
3. 安裝包不再附 `node_modules` 與 `pnpm-lock.yaml`。
4. 發版前的檢查、可重跑的發布步驟、npm 免 token 發布都保留。

不做的事：

- 不改 npm 套件的內容與發布方式，不改 Memoria 的任何功能與命令。
- 不替舊檔名另外上傳相容的副本，也不修改已發布的版本。
- 不改 `release.sh` 在 workflow 失敗時的訊息。它會誤導的情況是「分不到 macOS 機器」，發版不再使用 macOS 後就不會遇到。
- 不在發版流程檢查 CI 是否通過，所以 macOS 的測試失敗不會擋下發版。

## 現況

**現行 review**: review-5587487.md

| 外部狀態 | 查證命令 | 上次結果 | 查證日期 |
|---|---|---|---|
| 草稿 PR #24 的 CI（SCN-004） | `gh run view 52675191042` | 第 2 次執行全部通過；第 1 次只有 macOS 安裝測試分不到機器而被取消 | 2026-12-30 |
| 下一次發版（SCN-010） | `gh release list -L 1` | 最新仍是 v3.2.0，尚未發版 | 2026-12-30 |

等待的窗口是 v3.2.0 之後的第一次發版。判準見計畫步驟 6：Release 恰有 3 個檔案、npm 查得到同一版本、用 Release 上的 install.sh 可以完成安裝。

## 快速導覽

### 當前流程

推送 tag → 檢查與測試 → 四種機器各打包、各測一次 → 四個都完成才發布 → GitHub Release 有 9 個檔案。

### 變更後流程

推送 tag → 在 Linux 檢查、測試、打包一次並測試安裝 → 發布 → GitHub Release 有 3 個檔案。macOS 的安裝測試在推送到 `main` 時由 CI 執行。

## 關鍵差異

| 項目 | 變更前 | 變更後 |
|------|--------|--------|
| 安裝包檔名 | `memoria-{平台}-v{版本}.tar.gz`，共 4 個 | `memoria-v{版本}.tar.gz`，1 個 |
| 發版使用的機器 | Linux x64、Linux arm64、macOS Intel、macOS arm64 | Linux x64 |
| macOS 安裝測試 | 發版時執行，沒通過就不發布 | CI 執行，不影響發版 |
| 安裝包內容 | 含 `node_modules`、`pnpm-lock.yaml` | 不含 |
| `install.sh` 選檔 | 依平台選，清單外的平台拒絕安裝 | 固定下載同一個檔案，只檢查 Node 版本 |
| `install.sh --platform` | 決定下載哪個檔案 | 仍可使用，但不影響下載，並印一行說明 |
| 下載失敗 | 只有 curl 的 404 訊息 | 另外說明較舊的版本要用該版附的 `install.sh` |

## 涉及檔案

```text
scripts/
├── package-release-artifacts.sh   # 可改：檔名、不裝 node_modules、移除平台判斷
├── release.sh                     # 可改：發版後檢查用的檔名
├── test-installer-platform.sh     # 可改：網址與 --platform 的新行為
├── test-no-clone-install.sh       # 可改：檔名、內容與升級的檢查
└── check-delivery-parity.mjs      # 不改：以參數接收檔名
install.sh                         # 可改：網址、--platform、必要檔案清單、下載失敗的說明
.github/workflows/
├── release.yml                    # 可改：移除四平台打包，改在檢查工作裡打包一次
└── ci.yml                         # 可改：安裝包檔名、新增 macOS 安裝測試
src/、skills/、package.json         # 不可觸及：程式、技能與 npm 套件內容不變
docs/INSTALL.md、RELEASE.md、docs/HANDOVER.md、AGENTS.md、CHANGELOG.md   # 常青文件
```

## Gherkin 驗收劇本

```gherkin
Feature: 發版只產出一個通用安裝包，不依賴 macOS 機器

  @SCN-001
  Scenario: 發版流程只使用 Linux 機器並打包一次
    Given release workflow 的定義
    When 檢查它的所有工作
    Then 每個工作都在 Linux 機器執行
    And 安裝包只打包一次，並在發布之前通過安裝測試
    And 發布工作只上傳這一份安裝包、它的 sha256 檔與 install.sh

  @SCN-002
  Scenario: 安裝包不分平台，也不含用不到的檔案
    When 執行 release:package
    Then 產出 memoria-v{版本}.tar.gz 與它的 sha256 檔
    And 安裝包裡沒有 node_modules 與 pnpm-lock.yaml
    And npm 套件會交付的檔案都在安裝包裡，或列在既有的例外清單

  @SCN-003
  Scenario: 裝好的程式沒有 node_modules 也能完整使用
    Given 用這個安裝包安裝到一個新目錄
    When 執行 preflight、setup --serve、寫入、召回、doctor 與本機 UI
    Then 全部成功

  @SCN-004
  Scenario: Linux 打包的安裝包在 macOS 上可用
    Given CI 在 Linux 打包出安裝包
    When CI 的 macOS 工作下載同一份安裝包並執行 SCN-003 的流程
    Then 全部成功
    And 這個工作失敗或分不到機器時，不影響發版流程

  @SCN-005
  Scenario Outline: install.sh 在任何平台都下載同一個檔案
    Given 目前的平台是 {平台}
    When 執行 install.sh --version {版本} --print-release-url
    Then 印出的檔名是 memoria-v{版本}.tar.gz
    And 結束碼是 0

    Examples:
      | 平台 |
      | linux-x64 |
      | darwin-arm64 |
      | 原本不在支援清單的平台 |

  @SCN-006
  Scenario: 既有的 --platform 用法不會失敗
    When 執行 install.sh --platform darwin-arm64 --print-release-url
    Then 標準輸出只有通用安裝包的網址
    And 標準錯誤說明安裝包已不分平台，這個選項不影響下載
    And 結束碼是 0

  @SCN-007
  Scenario: 從 3.2.0 的安裝升級
    Given 一個用 3.2.0 安裝包裝好的目錄，以及它寫入過的記憶
    When 用新的 install.sh 安裝到同一個目錄
    Then 舊的 node_modules 與 pnpm-lock.yaml 已移除
    And 新版可以召回先前寫入的記憶

  @SCN-008
  Scenario: 下載不到安裝包時說明原因，並保留原本的安裝
    Given 目錄裡已有可用的安裝
    When 用新的 install.sh 指定一個沒有通用安裝包的版本
    Then 以非 0 結束，並說明 3.2.0 與更早的版本要用該版 release 附的 install.sh
    And 原本的安裝仍可執行

  @SCN-009
  Scenario Outline: 發版前的守門仍然有效
    Given {問題}
    When 執行發版流程
    Then 在發布之前就失敗

    Examples:
      | 問題 |
      | tag 與 package.json 的版本不同 |
      | CHANGELOG 沒有這個版本的段落 |
      | 安裝包少了 npm 套件會交付的檔案 |
      | 安裝測試失敗 |

  @SCN-010
  Scenario: 下一次正式發版
    Given 本 issue 已併入 main
    When 執行下一次發版
    Then GitHub Release 恰有 memoria-v{版本}.tar.gz、它的 sha256 檔與 install.sh
    And npm 查得到同一個版本
    And 用 Release 上的 install.sh 可以完成安裝
```

## Gherkin 核准紀錄
- **核准 commit**: 868ab53
- **核准來源**: 2026-12-30 使用者對「這三點都照建議，並核准 issue-55 的 10 項驗收條件、讓我開分支開始實作嗎？」回覆「可以」（SCN-001～SCN-010）

全部 Scenario 於 2026-12-30 核准。

## 重構步驟概要

依 [implementation-plan.md](./implementation-plan.md) 的「實作步驟」。

## 風險與首要驗證

- **最大風險**：`release.yml` 只有推送正式的 tag 才會執行，寫錯要到發版當下才發現，而那個 tag 已經公開，不能重用。
- **風險等級與理由**：Medium — 失敗會浪費一個版本號並要再發一版；發布步驟在打包與測試之後，npm 又排在最後，所以出錯時多半還沒有發布任何東西。不影響既有版本與使用者資料。
- **首要驗證**：合併前，把 `release.yml` 每個步驟的命令依序在乾淨副本執行一次，`gh` 與 `npm publish` 換成只記錄參數的替身，並用 SCN-009 的四種問題各跑一次。
- **選擇理由**：最可能出錯的是工作之間的檔名與上傳清單，實際執行命令可以直接驗到；另開測試用的 tag 會真的發布到 npm。
- **完成證據**：正常情況下替身收到的上傳清單恰為 3 個檔案；四種問題都在呼叫替身之前以非 0 結束。GitHub 上的工作相依與權限仍要等 SCN-010 才能確認。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | SCN-001～SCN-010 等使用者看過後核准 | 已解決（2026-12-30 全部核准） | 未核准前不開始實作；全部 Scenario |
| TBD-2 | `install.sh --platform` 要保留還是移除。建議保留但不影響下載，既有的自動化指令不會因此失敗 | 已解決（2026-12-30 使用者照建議）：保留，不影響下載 | SCN-005、SCN-006 |
| TBD-3 | 新的 `install.sh` 要不要能安裝 3.2.0 與更早的版本。建議不支援，只說明改用該版附的 `install.sh`；要支援就得一直保留平台清單 | 已解決（2026-12-30 使用者照建議）：不支援，下載失敗時說明改用該版附的安裝腳本 | SCN-008 |
| TBD-4 | macOS Intel 與 Linux arm64 不再有實機測試。建議接受：安裝包沒有平台相關的檔案，CI 仍測 Linux x64 與 macOS arm64 | 已解決（2026-12-30 使用者照建議）：接受不再實機測試 macOS Intel 與 Linux arm64 | SCN-004 |
| TBD-5 | 審查 S-1（需決策）：SCN-004 的 macOS 部分在合併前就能用草稿 PR 跑 CI 驗證 | 已解決（2026-12-30 使用者同意）：覆審通過後推送分支並開草稿 PR，只用來跑 CI，全部通過才合併，之後關閉。分不到 macOS 機器時重跑該項，一直分不到就先回報使用者 | SCN-004 |
| TBD-6 | 審查 N-1：安裝測試缺少安裝到全新目錄的情況 | 已解決（2026-12-30 使用者同意修正）：先安裝到兩層都不存在的目錄，再放入舊檔安裝第二次 | SCN-003、SCN-007 |
| TBD-7 | 審查 N-2：手動發版的指令會連舊安裝包一起上傳 | 已解決（2026-12-30 使用者同意修正）：指令寫明檔名 | 不改驗收 |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-30 | 建立 issue（來源：v3.2.0 發版因 macOS 機器不足拖到 43 分鐘，使用者詢問為什麼需要分平台打包） |
| 2026-12-30 | SCN-001～SCN-010 核准；TBD-1～TBD-4 定案 |
| 2026-12-30 | 獨立審查 review-15eddab：PASS，另有 1 項 SHOULD FIX（需決策）與 2 項 NICE TO HAVE |
| 2026-12-30 | TBD-5～TBD-7 定案：修正 N-1、N-2 並覆審，合併前以草稿 PR 跑 CI |
| 2026-12-30 | 增量覆審 review-5587487：PASS，沒有新發現 |
| 2026-12-30 | 草稿 PR #24 的 CI 全部通過，SCN-004 完成；SCN-010 等下一次發版觀察 |

---
**建立日期**: 2026-12-30  
**分級**: Medium（兩個 workflow、安裝與打包腳本、測試與文件；邏輯直觀，不動程式與 schema）  
**風險**: Medium — `release.yml` 要到正式發版才會真正執行\
**狀態**: 等待外部驗收窗（下一次發版）
