#!/usr/bin/env bash
# issue-51 步驟 1：標頭契約探測。
#
# 用法（repo 根目錄，先清掉指向真實資料的環境變數）：
#   env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST \
#     NODE_22_16={22.16.0 的 node 執行檔} bash docs/issues/issue-51/probe/run-probe.sh {空的輸出目錄}
#
# 只連本機：記錄伺服器綁 127.0.0.1；Chrome 用新建的 --user-data-dir，--host-resolver-rules 把
# evil.example 對到 127.0.0.1、localhost 與 127.0.0.1 照常、其他名稱一律解析失敗，--no-proxy-server。
# 自己起的行程以 PID 個別關掉，結束前列出殘留行程。
set -euo pipefail

OUT="${1:?usage: run-probe.sh OUTPUT_DIR (empty)}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
PROBE_DIR="$ROOT_DIR/docs/issues/issue-51/probe"
NODE_22_16="${NODE_22_16:-}"
CHROME="${CHROME:-/usr/bin/google-chrome}"

mkdir -p "$OUT"
if [ -n "$(ls -A "$OUT")" ]; then echo "output dir must be empty: $OUT" >&2; exit 2; fi
export MEMORIA_HOME="$OUT/memoria-home"
mkdir -p "$MEMORIA_HOME"

LOG="$OUT/capture.log"
PORTS="$OUT/ports.json"
SERVER_PID=""
BROKEN_PID=""

cleanup() {
    for pid in $SERVER_PID $BROKEN_PID; do
        if kill -0 "$pid" 2>/dev/null; then kill "$pid"; wait "$pid" 2>/dev/null || true; fi
    done
}
trap cleanup EXIT

start_capture() { # {log} {ports} → 設定 STARTED_PID
    node "$PROBE_DIR/capture-server.mjs" "$1" "$2" &
    STARTED_PID=$!
    for _ in $(seq 1 50); do [ -s "$2" ] && break; sleep 0.1; done
    [ -s "$2" ] || { echo "capture server did not start" >&2; exit 1; }
    # 確認 $! 就是 node 行程本身，不是子 shell
    local reported
    reported=$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid)" "$2")
    [ "$reported" = "$STARTED_PID" ] || { echo "PID mismatch: \$!=$STARTED_PID server=$reported" >&2; exit 1; }
}

marker() { printf '{"marker":"%s"}\n' "$1" >> "$LOG"; }

start_capture "$LOG" "$PORTS"
SERVER_PID=$STARTED_PID
API_PORT=$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).api)" "$PORTS")
PAGE_PORT=$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).page)" "$PORTS")
URL="http://localhost:$API_PORT"
echo "[probe] capture server pid=$SERVER_PID api=$API_PORT page=$PAGE_PORT"
ps -o pid=,args= -p "$SERVER_PID"

echo "[probe] 判準對照：curl 手動加 Origin"
marker curl-origin-control
curl -sS -o /dev/null -X POST "$URL/v1/recall" -H 'Origin: https://evil.example' -H 'Content-Type: text/plain' \
    -d '{"query":"probe","top_k":1}'

echo "[probe] curl 照文件範例（AGENTS.md Agent Runtime Quickstart）"
marker curl-doc-remember
curl -sS -o /dev/null -X POST "$URL/v1/remember" -H 'Content-Type: application/json' -d @"$ROOT_DIR/examples/session.sample.json"
marker curl-doc-health
curl -sf -o /dev/null "$URL/v1/health"
marker curl-nobody-wiki-build
curl -sf -o /dev/null -X POST "$URL/v1/wiki/build"

for node_bin in "$NODE_22_16" "$(command -v node)"; do
    [ -n "$node_bin" ] || continue
    ver=$("$node_bin" --version)
    echo "[probe] SDK MemoriaClient on $ver"
    marker "sdk-node-$ver"
    (cd "$ROOT_DIR" && "$node_bin" --import tsx "$PROBE_DIR/sdk-call.mts" "$URL")
    echo "[probe] node:http + fetch（downstream-http-sidecar 寫法的重現）on $ver"
    marker "node-http-$ver"
    "$node_bin" "$PROBE_DIR/node-http-call.mjs" "$URL"
done

echo "[probe] memoria adapter claude-code UserPromptSubmit on $(node --version)"
marker adapter-claude-code
echo '{"hook_event_name":"UserPromptSubmit","session_id":"probe-1","prompt":"probe"}' \
    | "$ROOT_DIR/cli" adapter claude-code --server "$URL" --project probe > "$OUT/adapter.out"
cat "$OUT/adapter.out"

run_chrome() { # {name} {url}
    local profile="$OUT/chrome-profile-$1"
    mkdir -p "$profile"
    timeout 60 "$CHROME" --headless=new --user-data-dir="$profile" \
        --no-first-run --no-default-browser-check --disable-extensions --disable-default-apps \
        --disable-background-networking --disable-component-update --disable-sync --no-pings \
        --metrics-recording-only --disable-domain-reliability --no-proxy-server \
        --host-resolver-rules="MAP evil.example 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1" \
        --virtual-time-budget=10000 --dump-dom "$2" > "$OUT/chrome-$1.dom" 2> "$OUT/chrome-$1.stderr" || {
        echo "chrome exited non-zero ($?) for $1; stderr:" >&2; tail -20 "$OUT/chrome-$1.stderr" >&2; }
    echo "[probe] chrome $1 DOM result:"
    sed -n '/<pre id="out">/,/<\/pre>/p' "$OUT/chrome-$1.dom"
    echo "[probe] 殘留 Chrome 行程（$1）："
    ps -eo pid=,args= | grep -F -- "$profile" | grep -v -F 'grep' || echo "  （無）"
}

echo "[probe] $("$CHROME" --version)"
marker chrome-cross-origin
run_chrome cross "http://127.0.0.1:$PAGE_PORT/attack.html"
marker chrome-rebind
run_chrome rebind "http://evil.example:$API_PORT/__probe/rebind.html"

echo "[probe] 結果表與判準"
set +e
node "$PROBE_DIR/summarize.mjs" "$LOG" "$PORTS" > "$OUT/table.md"
SUMMARY_EXIT=$?
set -e
cat "$OUT/table.md"
echo "[probe] summarize exit=$SUMMARY_EXIT"

echo "[probe] 失敗對照：丟掉 Origin 的擷取器必須讓判準對照失敗"
BROKEN_LOG="$OUT/broken.log"
BROKEN_PORTS="$OUT/broken-ports.json"
PROBE_DROP_ORIGIN=1 start_capture "$BROKEN_LOG" "$BROKEN_PORTS"
BROKEN_PID=$STARTED_PID
BROKEN_API=$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).api)" "$BROKEN_PORTS")
printf '{"marker":"curl-origin-control"}\n' >> "$BROKEN_LOG"
curl -sS -o /dev/null -X POST "http://localhost:$BROKEN_API/v1/recall" -H 'Origin: https://evil.example' \
    -H 'Content-Type: text/plain' -d '{"query":"probe","top_k":1}'
set +e
node "$PROBE_DIR/summarize.mjs" "$BROKEN_LOG" "$BROKEN_PORTS" --control-only > /dev/null
BROKEN_EXIT=$?
set -e
echo "[probe] broken capture summarize --control-only exit=$BROKEN_EXIT（預期 1）"

cleanup
SERVER_PID=""
BROKEN_PID=""
echo "[probe] done"
[ "$SUMMARY_EXIT" = 0 ] && [ "$BROKEN_EXIT" = 1 ]
