# Issue 54 - 決策記憶的演進：取代標記會讓記憶消失且無法復原、該取代時沒有提示、看不到取代歷史

## 文件清單
- [implementation-plan.md](./implementation-plan.md)

## 概述

決策改變時，agent 用 `remember --supersedes` 把舊記憶標成被取代（issue-5）。2026-12-29 盤點維護者本機的資料庫，共有 77 次取代，找到三個問題：

1. 取代標記會讓記憶從召回消失，指令卻回報成功，而且沒有指令能復原。v3.1.1 上重現了兩種情況：
   - 用同一句話 `--supersedes` 自己，那則記憶就消失。真實資料庫裡已有一則。
   - 決定從甲改成乙，之後又改回甲。重寫甲時，甲仍被乙隱藏，輸出只說「已存在」；加上 `--supersedes` 乙，甲、乙兩則都消失。
2. 該取代時沒有任何提示，全靠 agent 自己記得。現行筆記裡向量最相似的 24 對，讀過內容後，有 6 對的舊筆記已明確過時，卻仍是現行。
3. 從現行記憶看不出它取代過什麼、為什麼改。只能從舊記憶查到新的，反過來不行。

本 issue 做三件事：

1. 擋下自己取代自己，讓「改回舊決定」得到正確結果，並提供撤銷取代的方法。
2. `remember` 寫入後，列出最多 3 則內容相近的現行記憶，附上可直接執行的取代指令。只提示，不自動標記。
3. 召回結果標示取代過幾則舊記憶，並能列出整條演變和理由。

不做的事：

- 不自動判斷或自動標記取代，也不偵測矛盾。
- 不加「條件並存」「暫緩」這類裁決狀態。盤點的取代內容裡沒有看到需要它們的案例，舊做法仍適用時，新記憶會把條件直接寫進內文。
- 不做 Wiki 定稿、審核流程與論點證據（GitHub #17～#23 的提案）。
- 不新增 HTTP 端點，不改本機 UI，不改 BRIEF 的內容。
- 不掃描既有的漏標記憶。提示只在寫入新筆記時出現。

## 現況

**現行 review**: review-d69c1be.md

## 快速導覽

### 當前流程

remember 寫入新筆記 → agent 若記得，就自己找出舊記憶的 id，再加 `--supersedes` → 舊記憶從召回與 BRIEF 消失 → 標錯時無法復原，也看不到演變。

### 變更後流程

remember 寫入新筆記 → 輸出列出相近的現行記憶與取代指令 → agent 判斷後執行 `mark` → 召回標示取代過幾則 → `history` 查整條演變，標錯時用 `mark` 撤銷。

## 關鍵差異

| 項目 | 變更前 | 變更後 |
|------|--------|--------|
| 用同一句話取代自己 | 成功，記憶消失 | 失敗並說明原因，不寫入 |
| 改回舊決定（甲→乙→甲） | 甲、乙都消失 | 甲恢復為現行，乙被取代 |
| 重寫一句已被取代的話 | 只說「已存在」 | 另外說明它目前被誰取代、怎麼恢復 |
| 撤銷取代 | 沒有方法 | `mark {id} --clear-superseded` |
| 標記既有記憶被取代 | 要用完全相同的文字重跑 `remember` | 另可用 `mark {舊 id} --superseded-by {新 id}` |
| remember 後的提示 | 無 | 最多 3 則相近的現行記憶與取代指令 |
| 從現行記憶看歷史 | 無 | 召回標示則數，`history {id}` 列出整條演變 |

## 涉及檔案

```text
src/core/
├── db/memory-attributes.ts   # 可改：撤銷標記、取代關係的查詢
├── db/similar-notes.ts       # 新增：相近記憶的比對（唯讀）
├── db/memory-history.ts      # 新增：取代則數與演變的查詢（唯讀）
├── memoria.ts                # 可改：rememberNote 的取代檢查、markMemory、recall 附上則數、history 方法
├── types.ts                  # 可改：新欄位的型別
├── index.ts、db/index.ts     # 可改：匯出
├── utils.ts                  # 不改：重用 tokenizeQuery、notePairOf
├── recall-vector.ts          # 不可觸及：提示不使用語意查詢
└── db/recall.ts              # 不可觸及：召回路由與排序不變
src/cli/commands/remember.ts、mark.ts、recall.ts   # 可改：輸出與旗標
src/cli/commands/history.ts、src/cli.ts            # 新增命令與註冊
src/cli/supersession.ts                            # 新增：remember 與 mark 共用的取代訊息
src/ui/、src/server.ts、src/core/db/brief.ts       # 不可觸及
tests/、scripts/test-memory-attributes.sh、scripts/test-http-api.sh   # 可改：新增斷言
scripts/replay-similar-hints.mts                   # 新增：SCN-009 的重跑腳本，不進 npm 套件
skills/memoria-memory-sync/deployed/DEPLOYED_SKILL.md、DEPLOYED_REFERENCE.md   # 可改：看到提示時怎麼做、命令對照
docs/CLI.md、docs/CLI.zh-TW.md、docs/API.md、docs/API.zh-TW.md、docs/OPERATIONS.md、docs/agents/architecture.md、AGENTS.md、SPEC.md、CHANGELOG.md   # 常青文件
```

## Gherkin 驗收劇本

```gherkin
Feature: 決策改變時，記憶的取代關係正確、可復原、看得到歷史

  Background:
    Given 一個已初始化的隔離資料根，沒有設定語意召回

  @SCN-001
  Scenario: 記憶不能被自己取代
    Given 專案 demo 有一則筆記甲
    When 用與甲相同的文字執行 remember --supersedes，目標是甲的 session id 或 event id
    Then 指令以非 0 結束，訊息說明目標就是這則記憶自己
    And 沒有寫入任何標記，甲仍出現在召回
    And mark 甲 --superseded-by 甲 的結果相同

  @SCN-002
  Scenario: 撤銷取代
    Given 筆記甲已被筆記乙取代
    When 以甲的任一個 id 執行 mark --clear-superseded
    Then 甲重新出現在召回與 brief，輸出寫明原本取代它的是乙
    And 乙與甲的其他標記（durable、sensitivity、verify）不變
    And 對沒有被取代或不存在的記憶執行時，以非 0 結束並說明原因，不寫入

  @SCN-003
  Scenario: 改回舊決定
    Given 筆記甲已被筆記乙取代
    When 用與甲相同的文字執行 remember --supersedes 乙
    Then 召回只出現甲，乙標記為被甲取代
    And 輸出寫明甲已恢復為現行
    And 中間隔著其他取代（甲→乙→丙，再用甲取代丙）時，召回也只出現甲

  @SCN-004
  Scenario: 重寫一句已被取代的話
    Given 筆記甲已被筆記乙取代
    When 用與甲相同的文字執行 remember，不加 --supersedes
    Then 輸出說明甲目前被乙取代、召回看不到，並附上改回甲的做法
    And 取代標記不變

  @SCN-005
  Scenario: 直接標記既有記憶被取代
    Given 專案 demo 有現行的筆記甲與筆記乙
    When 執行 mark 甲 --superseded-by 乙 --note 理由
    Then 結果與寫入乙時加上 --supersedes 甲、--supersede-note 理由相同
    And git 摘要促升的決策也可以這樣標記
    And 任一個 id 不存在時，以非 0 結束並說明是哪一個，不寫入

  @SCN-006
  Scenario: 寫入後列出相近的現行記憶
    Given 專案 demo 有數則現行記憶，其中一則與即將寫入的筆記談同一件事
    When 執行 remember 寫入新筆記
    Then 輸出依相近程度列出最多 3 則現行記憶，每則有 id、日期與開頭文字
    And 附上可直接執行的取代指令
    And 沒有任何記憶因此被標記
    And --json 在 data 內以 similar 陣列提供相同內容

  @SCN-007
  Scenario: 不該提示的情況
    Given 有其他專案的相近記憶、已被取代的相近記憶，以及本次剛用 --supersedes 取代的記憶
    When 執行 remember
    Then 這些記憶都不出現在提示中
    And 沒有夠相近的記憶時，輸出與 JSON 都沒有提示欄位
    And 重跑完全相同的文字（沒有新增筆記）時不提示

  @SCN-008
  Scenario: 找相近記憶失敗時不影響寫入
    Given 找相近記憶的過程發生錯誤
    When 執行 remember
    Then 筆記照常寫入，結束碼為 0，只是沒有提示

  @SCN-009
  Scenario: 用真實紀錄確認提示準不準
    Given 維護者資料庫的副本，內有過去每一次同專案的取代
    When 依每則新筆記寫入當時的現行記憶重跑提示
    Then 至少 90% 的取代，舊記憶出現在提示中
    And 沒有取代任何記憶的筆記，出現提示的比例不超過 30%

  @SCN-010
  Scenario: 召回標示取代過幾則
    Given 筆記甲被乙取代，乙又被丙取代
    When recall 命中丙
    Then 輸出標示取代過 2 則，並指出用 history 查看
    And --json 與 HTTP 的命中帶有 supersedes_count 為 2
    And 沒有取代過別人的命中沒有這個欄位，排序與其他欄位和變更前相同

  @SCN-011
  Scenario: 列出整條演變
    Given 筆記甲被乙取代，乙又被丙取代，各有理由
    When 以甲、乙、丙任一個 id 執行 history
    Then 從現行的丙開始，由新到舊列出三則的 id、日期、完整內文與理由
    And 被取代的項目寫明被誰取代；當時有填 --supersede-note 的一併列出
    And --json 提供相同內容

  @SCN-012
  Scenario: 歷史資料不完整
    Given 有一則舊版留下的、標成被自己取代的記憶，另一則的取代者已被刪除
    When 分別執行 history
    Then 兩者都正常結束，每則記憶只列一次
    And 前者說明它被標成取代自己與撤銷的做法，後者說明取代者已不存在
    And 沒有取代關係的記憶顯示沒有取代紀錄；不存在的 id 以非 0 結束
```

## Gherkin 核准紀錄
- **核准 commit**: `16235ed`
- **核准來源**: 2026-12-29 使用者選擇「主要想改善現有決策記憶的演進」，並對三項範圍（擋下自我取代與可撤銷、寫入後提示相近記憶、召回標示與演變查詢）回覆「好可以」，同意先建立本規格。2026-12-29 使用者對 TBD-1～TBD-3 的建議與 12 條驗收條件回覆「照建議」，並同意開分支實作（SCN-001～SCN-012）。

全部 Scenario 於 2026-12-29 核准

## 風險與首要驗證

- **最大風險**：提示不準。提示太吵會被忽略；更糟的是 agent 照著提示標錯，正確的記憶就從召回與 BRIEF 消失。
- **風險等級與理由**：Medium。標錯不會刪除記憶本身，但會清掉先前 `mark --note` 寫的說明（TBD-5），而且在目前版本無法復原，所以撤銷功能要先完成。GitNexus 對 `rememberNote` 的 upstream impact 判為 HIGH，`recall` 使用的 `applyMemoryAttributes` 判為 CRITICAL；本 issue 不改後者，也不改召回的路由與排序，只在回傳前附加一個欄位，做法與既有的 git 來源欄位相同。
- **首要驗證**：先完成撤銷與循環的處理（SCN-001～SCN-005），再把比對程式放到維護者資料庫的副本上重跑過去的取代（SCN-009），數字達標才接到 `remember` 的輸出。
- **選擇理由**：真實紀錄能直接回答「過去該提示的有沒有提示到、不該提示的吵不吵」，自編的測試資料做不到。
- **完成證據**：SCN-009 的兩個比例達標；沒有取代標記的資料庫，recall 輸出在變更前後相同。

2026-12-29 的事前量測，用唯讀查詢重跑 75 次同專案的取代。另有 1 次跨專案、1 次取代自己，不列入。

| 做法 | 舊記憶排在前 3 名 | 說明 |
|------|------|------|
| 語意查詢，用事後已補齊的向量 | 74 / 75 | 寫入當下達不到 |
| 語意查詢，只用寫入當下已有的向量 | 52 / 75 | 向量索引要另外補，剛寫的筆記常常還沒有 |
| 字面比對（既有斷詞，罕見詞加權） | 75 / 75 | 不需要語意召回，最大的專案（468 則）約 0.05 秒 |

字面比對加上相近程度門檻後：

| 門檻 | 有提示到的取代 | 其他筆記也出現提示 |
|------|------|------|
| 0.10 | 74 / 75 | 37% |
| 0.12（建議） | 72 / 75 | 27% |
| 0.15 | 68 / 75 | 16% |

- 以 2026-12-01 分成前後兩段，0.12 的結果是 50 / 50 與 22 / 25，其他筆記都是 27%，沒有隨時間變差的跡象。
- 概述提到的 6 對漏標記憶，在 0.12 時都會出現提示。
- 限制：這 75 次都是 agent 當時已經想到要取代的，對沒想到的情況，實際效果可能差一些。

## 待確認事項

| 編號 | 事項 | 狀態 | 影響 |
|------|------|------|------|
| TBD-1 | 相近記憶改用字面比對，門檻 0.12；另一個選擇是 0.15，較安靜但會多漏 4 次 | 已解決：2026-12-29 使用者照建議採 0.12，接受約 27% 的其他筆記也會出現提示 | SCN-006～SCN-009 |
| TBD-2 | 改回舊決定時直接恢復舊記憶（建議）；另一個選擇是拒絕，要求先執行撤銷 | 已解決：2026-12-29 使用者照建議採直接恢復 | SCN-003、SCN-004 |
| TBD-3 | 指令介面：`mark` 新增 `--superseded-by` 與 `--clear-superseded`，並新增 `history` 命令 | 已解決：2026-12-29 使用者照建議採用 | SCN-001、SCN-002、SCN-005、SCN-010～SCN-012 |
| TBD-5 | 取代的理由和 `mark --note` 共用同一個欄位，所以 `history` 可能列出別次取代的理由，撤銷後 BRIEF 也可能印出「已停用」這類相反說明（review-3ca3a53 的 M-2）。建議：記錄取代時一律寫成這次的理由，沒給就清空，撤銷與恢復時也清空；代價是先前用 `mark --note` 寫的說明會消失 | 已解決：2026-12-29 使用者照建議採用。實作時另補兩個細節，不在使用者選項的原文內，已於同日告知：同一次取代重複記錄且沒給理由時保留原本的理由；git 促升不動使用者寫的說明，`history` 也不把它當理由 | SCN-002、SCN-011 |
| TBD-6 | 複審（review-ed7a630）的建議 S-1、S-2、N-1～N-5 要不要修。建議全部修正後再做一次增量覆審 | 已解決：2026-12-29 使用者同意全部修正，複審通過後合併進 main 並推送 | SCN-003～SCN-005 |
| TBD-7 | 最後一次複審（review-d69c1be）的 N-1、N-2：architecture.md 少寫一個 `supersededBy` 的例外；兩個條件目前行為正確但沒有測試 | 不影響本次交付：2026-12-29 協調者判定。追蹤：無，已驗過行為正確，下次修改這兩個檔案時一併處理 | SCN-004 |
| TBD-4 | GitHub #17～#23 的去向。目前維持原樣，本規格核准後再請使用者決定 | 待確認 | 不影響本 issue 的 Scenario |

## Timeline

| 日期 | 異動 |
|------|------|
| 2026-12-29 | 建立；盤點 77 次取代並量測提示做法 |
| 2026-12-29 | 核准 SCN-001～SCN-012（TBD-1～TBD-3） |
| 2026-12-29 | 第一次審查退回（review-3ca3a53），新增 TBD-5 |
| 2026-12-29 | 使用者決定 TBD-5：理由跟著取代走 |
| 2026-12-29 | 增量複審通過（review-ed7a630），新增 TBD-6 |
| 2026-12-29 | 使用者決定 TBD-6：全部修正，複審通過後合併並推送 |
| 2026-12-29 | 增量複審通過（review-d69c1be） |

---
**建立日期**: 2026-12-29  
**分級**: Medium（core 與 CLI 多檔，邏輯直觀；無 schema 變更、無新依賴；新增 1 個命令與 2 個旗標）  
**風險**: Medium — 標錯會讓正確的記憶從召回消失，需先有撤銷；recall 只附加欄位\
**狀態**: 已完成
