# 審查報告

- 範圍：完整交付範圍（issue-56），以增量覆審完成；本輪只為處理 review-89df903（PASS）的建議
- Reviewed BASE SHA：c5c1da3ea40b3d18b1104a8cb86469fe1765c6e6
- Reviewed HEAD SHA：52766dd1c15d5266be5c89caa3c99f0258f2cc2c
- Reviewed patch-id：13563294596ae366c4799e45c5311d89e62e7025
- 獨立 reviewer：Claude subagent（與 review-89df903 同一位，未參與規劃與實作）
- 審查日期：2026-12-30
- 增量覆審：上一份報告 review-89df903.md（PASS）；增量範圍 `89df903..52766dd`，共 2 個提交。89df903 是新 HEAD 的祖先、沒有改寫歷史，merge-base 仍是原 BASE，三項條件都成立

## 問題與風險

### MUST FIX

無。

### SHOULD FIX

無。

### NICE TO HAVE

- **N-1　TBD-9 的狀態不是規定的值。** `docs/issues/issue-56/README.md` 的 TBD-9 狀態以「不修」開頭；`docs/AGENTS.md`「待確認事項」只接受 `待確認`、`已解決`、`不影響本次交付`。`verify-artifact.py` 已對它印出提醒，之後掃描未收尾的 issue 時也會被列為狀態不合法。建議改成「已解決（2026-12-30 使用者同意）：不修，……」。這一欄屬於記帳區段，可以和保存本報告放在同一個提交，不影響 PASS。TBD-4 的「已知限制，不處理」是同一種情況，在上一個 HEAD 就存在，可以一起改。

## 上一份報告的建議

| 建議 | 使用者的選擇 | 結論 | 本輪確認方式 |
|---|---|---|---|
| S-1 分不到機器時的說明 | 修正 | 已修好 | `RELEASE.md`、`AGENTS.md`、`macos.yml` 都改成執行結果是 `failure`，並以附註文字判斷。對 3 次實際分不到機器的執行跑 `gh run view`，都印出 `The job was not acquired by Runner of type hosted`，並標出是哪個工作。常青文件與 workflow 已沒有把它說成 cancelled 的地方 |
| S-2 AC-7 的檢查沒有排進步驟 | 修正 | 已修好 | 步驟 5 已對應 AC-7，並寫明兩個命令都要有結果；步驟 3 的證據也說明了哪一個還不能執行 |
| S-3 觸發清單漏兩個檔案（需決策） | 做法 A | 已修好 | 清單只多了 `src/cli/setup-plan.ts` 與 `src/cli/agent-integration.ts`，沒有移除任何項目，`push` 與 `pull_request` 相同。重算最近 39 次推送，新舊清單都是觸發 10 次 |
| N-1 沒有 pnpm 的環境 | 修正 | 已修好 | 見下方 AC-5 |
| N-2 比對腳本會漏報 | 不修，只補說明 | 說明已補，內容屬實 | 程式碼沒有變，只改檔頭。逐項測試檔頭列的情況（註解、`\|\| true`、`if`、單元測試、排程、`needs`），確實都回報 OK；macOS 少一支測試、路徑不存在仍是 rc=1 |
| N-3 兩處說法 | 修正 | 已修好 | `ci.yml` 的新命令已實際執行，只列出 `main` 最新提交的那一次；`core` 組的秒數改為最近 8 次的 202～252 秒，與紀錄相符 |

## 已查核維度

其餘沿用 review-89df903.md。

### 增量內的檔案

| 檔案 | 結論 |
|---|---|
| `.github/workflows/macos.yml` | 正確。`install` 工作的步驟與命令集合和上一個 HEAD 相同，只改順序與條件；`package` 工作、權限、排程與手動觸發都沒有變。`actionlint` 1.7.12 沒有問題 |
| `AGENTS.md`、`RELEASE.md` | 說明與命令屬實；`release:docs-check` 通過 |
| `docs/issues/issue-56/README.md` | AC-4、AC-6 的修訂與使用者的選擇一致，核准來源、Timeline 與 TBD-5～TBD-10 對得起來；`## 現況` 在 `## 概述` 之後。狀態寫法見 N-1 |
| `docs/issues/issue-56/probe/compare-ci-tests.py` | 只改檔頭說明 |
| `docs/issues/issue-56/review-89df903.md` | 與上一輪交付的報告完全相同，新增後沒有再修改 |

### 重新查核的驗收

- **AC-2**（`macos.yml` 有改動）：通過。macOS 的 4 支測試都在，各執行一次；`ci.yml` 不在增量內。
- **AC-4**（清單修訂）：設定正確，每個路徑都對得到檔案。實際觸發仍由步驟 4、5 驗證。
- **AC-5**（步驟順序與條件改變）：設定正確。寫了一支小程式讀取 `macos.yml`，在 Linux 的乾淨副本照 GitHub 的 `if` 規則逐步執行 `install` 工作，起始環境沒有 pnpm：

  | 情況 | 結果 |
  |---|---|
  | 正常 | 全部步驟 rc=0。安裝包測試執行時沒有 pnpm，也還沒安裝依賴或建置；結束後安裝包的 SHA-256 與打包時相同 |
  | 安裝包被改成要求 pnpm | 安裝包測試失敗，npm 路徑的步驟照常執行並通過，整個工作是失敗 |
  | npm 路徑的第一支測試失敗 | 後面兩支照常執行並通過，整個工作是失敗 |

  兩條路徑各自回報結果。變更前 npm 路徑的第一支失敗後，後面兩支不會執行，現在會。
- **AC-6**（用詞修訂）：通過。「macOS 工作顯示取消，該次執行的結論是 `failure`」與 6 次實際紀錄相符，沒有改變核准的行為。
- **AC-7**（命令與說明改變）：內容正確。`ci.yml` 的命令有結果；`macos.yml` 的命令在合併前回 HTTP 404，已排進步驟 5。

### 相關失敗面

- **先設定 Node、後安裝 pnpm**：`setup-node` 不再指定 pnpm 快取，所以不需要 pnpm 先存在。它的自動快取只在 `package.json` 指定以 npm 為套件管理工具時啟用，本專案沒有這個欄位。
- **前置步驟失敗**：安裝 pnpm、依賴或建置失敗時，後面的測試仍會執行並跟著失敗，紀錄會多幾個紅燈，但整個工作一定是失敗，不會誤報成功。

### 限制

- 仍沒有在 macOS 或 GitHub 上執行新的步驟順序；上面的模擬不執行 `uses` 的 action，以步驟 4 的實際執行為準。

## 流程判定

PASS

PASS 只適用於上列 Reviewed HEAD SHA；之後提交 README 記帳區段與本報告以外的檔案會讓它失效，提交前先告知使用者（review-evidence.md「審查之後的提交」）。
