#!/usr/bin/env bash
# issue-46 Task 1.2：在一或多個 Node 執行檔上跑 probe.mjs。
# 用法：bash run-probe.sh <輸出目錄> <node 執行檔>...
# 選用環境變數：PROBE_VECTORS_DB 指向 libSQL 向量庫（探測時會複製一份，不動原檔）。
set -euo pipefail
OUT_ROOT="$1"; shift
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="$(cd "$HERE/../../../.." && pwd)"
mkdir -p "$OUT_ROOT"

# 舊版資料庫：用目前（better-sqlite3）的 CLI 建立，內容涵蓋 session、決策、筆記與 tree index。
LEGACY_HOME="$OUT_ROOT/legacy-home"
rm -rf "$LEGACY_HOME"
( cd "$REPO"
  MEMORIA_HOME="$LEGACY_HOME" ./cli init >/dev/null
  MEMORIA_HOME="$LEGACY_HOME" ./cli sync examples/session.sample.json >/dev/null
  MEMORIA_HOME="$LEGACY_HOME" ./cli remember "探測用筆記：資料庫驅動遷移" --project probe --rationale "legacy fixture" >/dev/null
  MEMORIA_HOME="$LEGACY_HOME" ./cli index build >/dev/null )
echo "legacy db built with $(cd "$REPO" && node -p "require('./package.json').version") on $(node -v)"

for NODE_BIN in "$@"; do
  V="$("$NODE_BIN" -v)"
  OUT="$OUT_ROOT/$V"
  echo "== $V"
  ( cd "$REPO" && PROBE_REPO="$REPO" PROBE_OUT_DIR="$OUT" PROBE_OLD_DB="$LEGACY_HOME/.memory/sessions.db" \
      "$NODE_BIN" --import tsx "$HERE/probe.mjs" ) || echo "probe exited $?"
done
