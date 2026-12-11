#!/usr/bin/env bash
# issue-51 SCN-005：既有呼叫端不改標頭，對實作後真的 memoria serve（預設 127.0.0.1）照常讀寫。
#
# 用法（repo 根目錄，先 pnpm run build，並清掉指向真實資料的環境變數）：
#   env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST \
#     NODE_22_16={22.16.0 的 node 執行檔} bash docs/issues/issue-51/probe/check-callers.sh OUTPUT_DIR
# 呼叫端：curl 照 AGENTS.md「Agent Runtime Quickstart」、SDK MemoriaClient（Node 22.16.0 與目前的 node）、
# downstream-http-sidecar 寫法的重現（node:http + fetch）、memoria adapter claude-code / codex 的 UserPromptSubmit。
# antigravity 的 hook 事件不同（PreInvocation），由 scripts/test-antigravity-adapter.sh 覆蓋。
# 第二段（review-365e8d3）：另起一個綁在 ::ffff:127.0.0.1 的 serve，SDK、fetch 與 adapter 照它印出的網址連線。
# fetch 會把 Host 寫成 new URL(...).host（[::ffff:7f00:1]），curl -g 則照原字面送。
# 自己起的 memoria 以 PID 關掉。
set -euo pipefail

OUT="${1:?usage: check-callers.sh OUTPUT_DIR (empty)}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
PROBE_DIR="$ROOT_DIR/docs/issues/issue-51/probe"
NODE_22_16="${NODE_22_16:-}"
mkdir -p "$OUT"
if [ -n "$(ls -A "$OUT")" ]; then echo "output dir must be empty: $OUT" >&2; exit 2; fi
[ -f "$ROOT_DIR/dist/cli.mjs" ] || { echo "run pnpm run build first" >&2; exit 2; }

export MEMORIA_HOME="$OUT/memoria-home"
node "$ROOT_DIR/dist/cli.mjs" init >/dev/null
SERVER_PID=""; MAPPED_PID=""
cleanup() {
    for PID in "$MAPPED_PID" "$SERVER_PID"; do
        if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then kill "$PID"; wait "$PID" 2>/dev/null || true; fi
    done
}
trap cleanup EXIT
node "$ROOT_DIR/dist/cli.mjs" serve --port 0 --json > "$OUT/serve.out" 2> "$OUT/serve.err" &
SERVER_PID=$!
for _ in $(seq 1 100); do [ -s "$OUT/serve.out" ] && break; sleep 0.1; done
PORT=$(node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8').split('\n')[0]).port))" "$OUT/serve.out")
URL="http://localhost:$PORT"
echo "[callers] memoria serve pid=$SERVER_PID $(head -1 "$OUT/serve.out")"

echo "[callers] curl（AGENTS.md Agent Runtime Quickstart）"
curl -sS -X POST "$URL/v1/remember" -H 'Content-Type: application/json' -d @"$ROOT_DIR/examples/session.sample.json" \
    | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));if(d.ok!==true)throw new Error(JSON.stringify(d));console.log('  POST /v1/remember ok')"
curl -sS -X POST "$URL/v1/recall" -H 'Content-Type: application/json' -d '{"query":"TS migration","top_k":5,"mode":"hybrid","scope":"project:Memoria"}' \
    | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));if(d.ok!==true)throw new Error(JSON.stringify(d));console.log('  POST /v1/recall ok')"
curl -sf "$URL/v1/health" >/dev/null && echo "  GET /v1/health ok"
curl -sf -X POST "$URL/v1/wiki/build" >/dev/null && echo "  POST /v1/wiki/build（沒有 body）ok"

for node_bin in "$NODE_22_16" "$(command -v node)"; do
    [ -n "$node_bin" ] || continue
    (cd "$ROOT_DIR" && "$node_bin" --import tsx "$PROBE_DIR/sdk-call.mts" "$URL")
    "$node_bin" "$PROBE_DIR/node-http-call.mjs" "$URL"
done

# adapter 是 fail-open：伺服器拒絕時仍 exit 0、additionalContext 是空字串，所以判準是帶出 curl 寫入的記憶。
check_adapters() {
    local url="$1" tag="$2" adapter OUT_JSON
    for adapter in claude-code codex; do
        OUT_JSON=$(echo '{"hook_event_name":"UserPromptSubmit","session_id":"guard-1","prompt":"TS migration","cwd":"/tmp","transcript_path":"/dev/null"}' \
            | node "$ROOT_DIR/dist/cli.mjs" adapter "$adapter" --server "$url" --project Memoria)
        echo "$OUT_JSON" > "$OUT/adapter-$adapter$tag.json"
        node -e "
const c=JSON.parse(process.argv[1]).hookSpecificOutput?.additionalContext??'';
if(!c.includes('TS-first')) throw new Error('additionalContext 沒有帶出記憶：'+JSON.stringify(c));
console.log('  $adapter: additionalContext 帶出記憶（'+c.length+' 字）')" "$OUT_JSON"
    done
}
echo "[callers] memoria adapter（UserPromptSubmit 的 additionalContext 要帶出 curl 寫入的記憶）"
check_adapters "$URL" ""

echo "[callers] 綁在 ::ffff:127.0.0.1 的 serve，照它印出的網址連線（review-365e8d3）"
MAPPED_HOME="$OUT/memoria-home-mapped"
MEMORIA_HOME="$MAPPED_HOME" node "$ROOT_DIR/dist/cli.mjs" init >/dev/null
MEMORIA_HOME="$MAPPED_HOME" node "$ROOT_DIR/dist/cli.mjs" serve --host ::ffff:127.0.0.1 --port 0 > "$OUT/serve-mapped.out" 2> "$OUT/serve-mapped.err" &
MAPPED_PID=$!
for _ in $(seq 1 100); do grep -q 'listening on' "$OUT/serve-mapped.out" 2>/dev/null && break; sleep 0.1; done
MAPPED_URL=$(grep -o 'listening on http://[^ ]*' "$OUT/serve-mapped.out" | sed 's/^listening on //')
[ -n "$MAPPED_URL" ] || { echo "  啟動訊息沒有網址"; cat "$OUT/serve-mapped.out" "$OUT/serve-mapped.err"; exit 1; }
echo "  memoria serve pid=$MAPPED_PID 印出 $MAPPED_URL"
curl -sS -g -X POST "$MAPPED_URL/v1/remember" -H 'Content-Type: application/json' -d @"$ROOT_DIR/examples/session.sample.json" \
    | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));if(d.ok!==true)throw new Error(JSON.stringify(d));console.log('  curl -g POST /v1/remember ok')"
node -e "fetch(process.argv[1]+'/v1/health').then(r=>{console.log('  fetch GET /v1/health，Host '+new URL(process.argv[1]).host+' -> '+r.status);if(r.status!==200)process.exit(1)})" "$MAPPED_URL"
for node_bin in "$NODE_22_16" "$(command -v node)"; do
    [ -n "$node_bin" ] || continue
    (cd "$ROOT_DIR" && "$node_bin" --import tsx "$PROBE_DIR/sdk-call.mts" "$MAPPED_URL")
done
check_adapters "$MAPPED_URL" "-mapped"
