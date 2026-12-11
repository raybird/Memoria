#!/usr/bin/env bash
# issue-51 TBD-9：經埠轉發換了本機埠（例如 ssh -L 9000:localhost:3917）時，送出的 Host 是 localhost:{轉發埠}。
# 對真的 memoria serve（預設 127.0.0.1）架一個 node:net 的 TCP 轉發器，從轉發埠以 http://localhost:{轉發埠}
# 讀寫，應回 200；同一個轉發埠帶攻擊者的 Host 仍回 403。
#
# 用法（repo 根目錄，先 pnpm run build，並清掉指向真實資料的環境變數）：
#   env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST \
#     bash docs/issues/issue-51/probe/run-port-forward-check.sh OUTPUT_DIR
# 結束碼：0 表示轉發的讀寫都回 200、攻擊者的 Host 回 403；1 表示不符。自己起的行程以 PID 關掉。
set -euo pipefail

OUT="${1:?usage: run-port-forward-check.sh OUTPUT_DIR (empty)}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
mkdir -p "$OUT"
if [ -n "$(ls -A "$OUT")" ]; then echo "output dir must be empty: $OUT" >&2; exit 2; fi
[ -f "$ROOT_DIR/dist/cli.mjs" ] || { echo "run pnpm run build first" >&2; exit 2; }

export MEMORIA_HOME="$OUT/memoria-home"
node "$ROOT_DIR/dist/cli.mjs" init >/dev/null
SERVER_PID=""; FWD_PID=""
cleanup() {
    for PID in "$FWD_PID" "$SERVER_PID"; do
        if [ -n "$PID" ] && kill -0 "$PID" 2>/dev/null; then kill "$PID"; wait "$PID" 2>/dev/null || true; fi
    done
}
trap cleanup EXIT

node "$ROOT_DIR/dist/cli.mjs" serve --port 0 --json > "$OUT/serve.out" 2> "$OUT/serve.err" &
SERVER_PID=$!
for _ in $(seq 1 100); do grep -q '"step":"serve"' "$OUT/serve.out" 2>/dev/null && break; sleep 0.1; done
API_PORT=$(node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').split('\n').filter(Boolean).map(JSON.parse).find(x=>x.step==='serve');process.stdout.write(String(l.port))" "$OUT/serve.out")

# The forwarder copies bytes both ways and never touches the request, like ssh -L.
node -e "
const net=require('net');const target=Number(process.argv[1]);
const s=net.createServer(c=>{const u=net.connect(target,'127.0.0.1');c.pipe(u);u.pipe(c);c.on('error',()=>u.destroy());u.on('error',()=>c.destroy())});
s.listen(0,'127.0.0.1',()=>console.log(s.address().port));" "$API_PORT" > "$OUT/forwarder.out" &
FWD_PID=$!
for _ in $(seq 1 50); do [ -s "$OUT/forwarder.out" ] && break; sleep 0.1; done
FWD_PORT=$(head -1 "$OUT/forwarder.out")
echo "[forward] memoria 127.0.0.1:$API_PORT（pid $SERVER_PID），轉發器 127.0.0.1:$FWD_PORT -> $API_PORT（pid $FWD_PID）"

FAIL=0
check() {
    local want="$1" label="$2" got; shift 2
    got=$(curl -s -o "$OUT/body" -w '%{http_code}' --max-time 10 "$@" || true)
    echo "  $label -> $got（應為 $want）"
    [ "$got" = "$want" ] || { FAIL=1; cat "$OUT/body"; echo; }
}
F="http://localhost:$FWD_PORT"
check 200 "GET $F/v1/health（Host: localhost:$FWD_PORT）" "$F/v1/health"
check 200 "GET $F/v1/brief" "$F/v1/brief"
check 200 "POST $F/v1/remember（application/json）" -X POST "$F/v1/remember" -H 'Content-Type: application/json' \
    -d '{"project":"fwd","summary":"forwarded","events":[{"event_type":"DecisionMade","timestamp":"2026-12-11T00:00:00Z","content":{"decision":"via port forward"}}]}'
check 200 "GET http://127.0.0.1:$FWD_PORT/v1/stats" "http://127.0.0.1:$FWD_PORT/v1/stats"
check 403 "GET $F/v1/brief，Host: evil.example:$FWD_PORT" -H "Host: evil.example:$FWD_PORT" "$F/v1/brief"
STATS=$(curl -s "http://127.0.0.1:$API_PORT/v1/stats" | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));process.stdout.write(d.data.sessions+'/'+d.data.events)")
echo "  直連 /v1/stats 的 sessions/events：$STATS（經轉發寫入的 1 筆）"
[ "$STATS" = "1/1" ] || FAIL=1

if [ "$FAIL" = 0 ]; then echo "OK 經轉發埠以 localhost 讀寫都回 200，攻擊者的 Host 回 403"; else echo "FAIL"; fi
exit "$FAIL"
