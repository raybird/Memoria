#!/usr/bin/env bash
# issue-51 SCN-005：既有呼叫端不改標頭，對實作後真的 memoria serve（預設 127.0.0.1）照常讀寫。
#
# 用法（repo 根目錄，先 pnpm run build，並清掉指向真實資料的環境變數）：
#   env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST \
#     NODE_22_16={22.16.0 的 node 執行檔} bash docs/issues/issue-51/probe/check-callers.sh OUTPUT_DIR
# 呼叫端：curl 照 AGENTS.md「Agent Runtime Quickstart」、SDK MemoriaClient（Node 22.16.0 與目前的 node）、
# downstream-http-sidecar 寫法的重現（node:http + fetch）、memoria adapter claude-code / codex 的 UserPromptSubmit。
# antigravity 的 hook 事件不同（PreInvocation），由 scripts/test-antigravity-adapter.sh 覆蓋。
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
SERVER_PID=""
cleanup() { if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then kill "$SERVER_PID"; wait "$SERVER_PID" 2>/dev/null || true; fi; }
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

echo "[callers] memoria adapter（UserPromptSubmit 的 additionalContext 要帶出 curl 寫入的記憶）"
for adapter in claude-code codex; do
    OUT_JSON=$(echo '{"hook_event_name":"UserPromptSubmit","session_id":"guard-1","prompt":"TS migration","cwd":"/tmp","transcript_path":"/dev/null"}' \
        | node "$ROOT_DIR/dist/cli.mjs" adapter "$adapter" --server "$URL" --project Memoria)
    echo "$OUT_JSON" > "$OUT/adapter-$adapter.json"
    node -e "
const o=JSON.parse(process.argv[1]);const s=JSON.stringify(o);
if(!/TS/.test(s)) throw new Error('additionalContext 沒有帶出記憶：'+s);
console.log('  $adapter: additionalContext 帶出記憶（'+s.length+' bytes）')" "$OUT_JSON"
done
