# Issue 52 - 召回效益看不出來源：記錄每次召回的命中組成，報告語意召回與各來源記憶的實際貢獻

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

2026-12-16 用維護者本機的資料庫評估 Memoria 是否真的有幫助，資料期間 2026-07-28 到 2026-12-14。只能得到粗略結論，主要缺口是量測：

- 410 次召回中有 259 次 explicit 回報，平均效用 0.42；10 月、11 月、12 月分別是 0.37、0.43、0.42，沒有變好。
- 可召回的 1,941 筆決策只有 222 筆曾被評為有用。git 摘要促升的事件有 1,378 筆，手寫筆記有 584 筆；有用率依序是 release 0.74、commit_range 0.68、merge 0.56，手寫筆記 0.66 到 0.72。
- `routeUtility` 顯示 hybrid_vector 0.44、keyword 0.42。不過部署的 skill 一律要求 `--mode vector`，落到 keyword 的召回多半來自其他情境，兩組查詢不同，這個差距不能當成語意召回的效益。

目前 `recall_telemetry` 每次召回只存一個分數：

- 看不出有用的命中是不是只靠語意索引找到，語意召回的貢獻因此量不到。
- 看不出零分召回回傳的是哪些來源的記憶，無法判斷自動促升的 git 摘要有沒有稀釋結果。
- `feedback --hits` 的歸因只累加到 `memory_utility`，沒有記下是哪一次召回。

本 issue 只補量測：

1. 召回時記下回傳的命中與「是否只靠語意找到」。
2. 回報時記下該次指名的命中與分數。
3. `stats` 新增一個報告，列出語意召回的貢獻與各來源記憶的有用率。

召回的排序、`route_mode`、預設模式、skill 指引、git 摘要的促升規則與 BRIEF 都不變。要不要改語意召回預設或促升規則，等資料累積後另開 issue 決定。

## 現況

**現行 review**: review-4cee12b.md

## 涉及檔案

```text
src/core/
├── db/schema.ts        # 可改：migration 為 recall_telemetry 加兩個欄位
├── db/telemetry.ts     # 可改：寫入命中組成與回報的命中；新增效益報告查詢
├── memoria.ts          # 可改：recall() 把命中交給遙測；新增效益報告的 core 方法
├── types.ts            # 可改：報告的型別
├── recall-vector.ts    # 不可觸及：語意召回與降級行為不變
└── db/git-promote.ts   # 不可觸及：促升規則不變
src/cli/commands/stats.ts   # 可改：新增 --effectiveness 旗標
skills/                     # 不可觸及：skill 指引不變
tests/                      # 可改：新增 node:test 單元測試
scripts/test-migrations.sh、scripts/test-vector-recall.sh、scripts/test-cli-memory.sh  # 可改：新增斷言
docs/CLI.md、docs/CLI.zh-TW.md、docs/OPERATIONS.md、docs/agents/architecture.md、AGENTS.md  # 常青文件
```

## Gherkin 驗收劇本

```gherkin
Feature: 從召回紀錄看出語意召回與各來源記憶的實際貢獻

  Background:
    Given 一個已初始化的隔離資料根，裡面有手寫筆記、git 摘要促升的記憶與一般 session 記憶

  @SCN-001
  Scenario: 召回時記下回傳的命中與找到它的方式
    Given 語意召回已啟用（測試用 stub provider）
    When 以 --mode vector 執行 recall，回傳的命中裡有只靠語意索引找到的，也有關鍵字找得到的
    Then 該次召回的紀錄列出每一筆回傳命中的 id
    And 只靠語意索引找到的命中標記為語意獨有，其他不標記
    And recall 回傳給呼叫端的命中、排序、meta 與變更前相同

  @SCN-002
  Scenario: 回報時記下指名的命中與分數
    Given 一次已記錄命中組成的召回
    When 以 feedback --signal explicit --score 0.9 --hits 指名其中兩筆
    Then 該次召回的紀錄記下這兩筆命中與分數 0.9
    And memory_utility 的累加與變更前相同

  @SCN-003
  Scenario: 報告語意召回貢獻了多少有用命中
    Given 期間內有數次已回報的召回，指名的命中裡有語意獨有的，也有關鍵字找得到的
    When 執行 stats --effectiveness
    Then 報告列出期間內指名為有用（分數 0.5 以上）的命中數，以及其中語意獨有的筆數與比例
    And 列出計算所根據的召回數

  @SCN-004
  Scenario: 依來源報告記憶的有用率
    Given 期間內回傳過手寫筆記、各類 git 摘要與一般 session 記憶
    When 執行 stats --effectiveness
    Then 報告依來源分組（手寫筆記、git 的 merge／release／commit_range／branch／tag、其他）列出回傳次數、被指名有用的次數與有用率
    And 另列零分召回回傳的命中來自哪些來源
    And 另列不限期間、各來源曾被評為有用的記憶數與占該來源記憶總數的比例
    And 一則手寫筆記只算一筆

  @SCN-005
  Scenario: 舊紀錄與資料不足
    Given 期間內有變更前留下、沒有命中組成的召回紀錄
    When 執行 stats --effectiveness
    Then 這些紀錄不列入命中組成的計算，報告另列它們的筆數
    And 某一項沒有任何可計算的資料時，報告寫明資料不足，不寫成 0%

  @SCN-006
  Scenario: 命中組成寫入失敗時召回照常回傳
    Given 寫入命中組成時發生錯誤
    When 執行 recall
    Then recall 照常回傳命中，且與變更前相同

  @SCN-007
  Scenario: 舊資料庫升級
    Given 一個變更前版本建立、已有召回紀錄的資料庫
    When 新版開啟這個資料庫
    Then migration 補上新欄位，原有召回紀錄與分數都讀得到
    And 不加 --effectiveness 的 stats 輸出與變更前相同
```

`stats --effectiveness` 的期間用 `--window P<n>D`，預設 P30D，與 `--zero-utility` 相同；`--json` 輸出 `MemoriaResult` envelope。本 issue 不新增 HTTP 端點。

## Gherkin 核准紀錄
- **核准 commit**: bd8d1ea
- **核准來源**: 2026-12-16 使用者選擇「只補量測」：每次召回記下回傳的記憶（id、來源類型、是否只靠語意找到），stats 依此報告語意召回的貢獻與各來源記憶的有用率；召回預設與寫入規則都不動。2026-12-16 使用者對有用門檻 0.5、`stats --effectiveness`、預設期間 P30D、來源分組、舊紀錄另列與資料不足的寫法、只做 CLI 這五項回覆「可以」（SCN-001～SCN-007）。

全部 Scenario 於 2026-12-16 核准

## 風險與首要驗證

- **最大風險**：命中組成寫在 `recall()` 的遙測路徑上，而 recall 是 CLI、HTTP 與本機 UI 共用的核心路徑。寫入出錯、變慢或改到回傳內容，會影響每一次召回。
- **風險等級與理由**：Medium。GitNexus 對 `logRecallTelemetry` 的 upstream impact 判為 HIGH（recall、createServer、createUiRouter、verifyVectorReadiness 共 4 個流程）。但現有遙測寫入已包在 try/catch 裡、失敗不影響召回，本 issue 只加欄位、不改回傳內容，所以不到 High；做法與 issue-35 相同。
- **首要驗證**：主要實作前先加 characterization test：固定資料下，recall 的 JSON 輸出（去掉 latency 與 recall_id）和 feedback 對 memory_utility 的寫入，在變更前後要完全一致。另外在 `test-migrations.sh` 用變更前的資料庫跑 migration。
- **選擇理由**：最怕的是不小心改到既有輸出。先固定輸出，比事後逐一比對所有呼叫端更直接。
- **完成證據**：characterization test 在變更前後都通過；SCN-006 的故障注入測試證明寫入失敗時 recall 照常回傳。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | SCN-001 到 SCN-007 的可觀察細節：有用門檻 0.5、旗標名 --effectiveness、預設期間 P30D、來源分組方式、只做 CLI 不加 HTTP | 已解決：2026-12-16 使用者照建議核准五項 | 未核准前所有 Scenario 都不能實作 |
| TBD-2 | BRIEF.md 的效果要不要量測、怎麼量測。2026-12-16 使用者決定不納入本 issue；目前沒有可靠的觀測點，要量只能讓 agent 主動回報用到哪一條，會增加每個 session 的負擔 | 待確認 | 不影響本 issue 的 Scenario；決定要做時另開 issue |
| TBD-3 | 累積多少資料之後，再決定語意召回預設與 git 摘要促升規則；屆時另開 issue | 待確認 | 不影響本 issue 的 Scenario |
| TBD-4 | SCN-004 列了 git 的 tag 組，但 `summary_type` 只有 commit_range／branch／merge／release，tag 產生的摘要是 release | 已解決：2026-12-17 tag 併入 release，另加摘要已刪除時才出現的 `git:unknown`；review-4eaedb3 判定不改變條件、動作與結果，原核准有效 | 報告沒有獨立的 tag 組 |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-16 | 建立；使用者選擇只補量測，BRIEF 量測不納入（TBD-2） |
| 2026-12-16 | 核准 SCN-001～SCN-007（TBD-1） |
| 2026-12-17 | 步驟 1～6 完成：migration 19、`hit_refs`／`outcome_hits` 寫入、`stats --effectiveness`、回歸與文件；SCN-004 的 tag 組依實際 `summary_type` 併入 release（見實作計畫步驟 5）；狀態改為待審查 |
| 2026-12-17 | 獨立審查 review-4eaedb3 判 PASS（無 MUST FIX／SHOULD FIX，NICE TO HAVE 5 項）；狀態改為審查通過 |
| 2026-12-17 | 使用者選擇處理 review-4eaedb3 的 NICE TO HAVE 3、5（只改文件，4cee12b）；增量覆審 review-4cee12b 判 PASS |
| 2026-12-17 | 使用者同意合併與推送；rebase 後 fast-forward 進 main；狀態改為已完成 |
| 2026-12-17 | main 於 `0eb343c` 推送後 GitHub CI run 49989541036 success，十個工作全部 success |

---
**建立日期**: 2026-12-16  
**分級**: Medium（migration 加 2 欄 + 遙測寫入 + stats 新旗標 + 文件；零新依賴，不新增命令）  
**風險**: Medium — recall 是共用核心路徑，承諾只加欄位、既有輸出不變\
**狀態**: 已完成
