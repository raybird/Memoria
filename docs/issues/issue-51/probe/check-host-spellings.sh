#!/usr/bin/env bash
# issue-51 review-365e8d3：對真的 memoria serve 以原始 socket 送指定的 Host（curl 與 fetch 會改寫 Host，這裡不會），
# 逐一比對狀態碼。每個綁定位址各起一個伺服器：綁定位址的兩種寫法（Node 的與 URL 標準的）放行，
# 其他等價寫法與攻擊者的名稱都要 403。
#
# 用法（repo 根目錄，先 pnpm run build，並清掉指向真實資料的環境變數）：
#   env -u LIBSQL_URL -u MEMORIA_EMBED_PROVIDER -u MEMORIA_VECTOR_TIMEOUT_MS -u MEMORIA_HOME -u MEMORIA_HOST \
#     bash docs/issues/issue-51/probe/check-host-spellings.sh OUTPUT_DIR
# 結束碼：0 表示每一列都符合；1 表示有不符。自己起的行程以 PID 關掉。
set -euo pipefail

OUT="${1:?usage: check-host-spellings.sh OUTPUT_DIR (empty)}"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../../.." && pwd)"
mkdir -p "$OUT"
if [ -n "$(ls -A "$OUT")" ]; then echo "output dir must be empty: $OUT" >&2; exit 2; fi
[ -f "$ROOT_DIR/dist/cli.mjs" ] || { echo "run pnpm run build first" >&2; exit 2; }

export MEMORIA_HOME="$OUT/memoria-home"
node "$ROOT_DIR/dist/cli.mjs" init >/dev/null
SERVER_PID=""
stop() { if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then kill "$SERVER_PID"; wait "$SERVER_PID" 2>/dev/null || true; fi; SERVER_PID=""; }
trap stop EXIT

FAIL=0
# check BIND "HOST|STATUS"...: P in HOST is replaced by the server's port.
check() {
    local bind="$1"; shift
    node "$ROOT_DIR/dist/cli.mjs" serve --host "$bind" --port 0 --json > "$OUT/serve.out" 2> "$OUT/serve.err" &
    SERVER_PID=$!
    for _ in $(seq 1 100); do grep -q '"step":"serve"' "$OUT/serve.out" 2>/dev/null && break; sleep 0.1; done
    local port; port=$(node -e "const l=require('fs').readFileSync(process.argv[1],'utf8').split('\n').filter(Boolean).map(JSON.parse).find(x=>x.step==='serve');process.stdout.write(String(l.port))" "$OUT/serve.out")
    echo "[spellings] 綁 $bind（pid $SERVER_PID，port P=$port）"
    node -e "
const net=require('net');const [bind,port,...rows]=process.argv.slice(1);
const send=(host)=>new Promise((res)=>{const c=net.connect({host:bind,port:Number(port)});let buf='';
  c.on('connect',()=>c.write('GET /v1/health HTTP/1.1\r\nHost: '+host+'\r\nConnection: close\r\n\r\n'));
  c.on('data',d=>buf+=d);c.on('end',()=>res(buf.split(' ')[1]));c.on('error',e=>res('ERR '+e.code))});
(async()=>{let bad=0;for(const row of rows){const [h,want]=row.split('|');const host=h.replace(/P\$/,port);const got=await send(host);
  const ok=got===want;if(!ok)bad++;console.log('  '+(ok?'ok ':'BAD')+' Host '+JSON.stringify(h)+' -> '+got+'（應為 '+want+'）')}process.exit(bad?1:0)})()" \
        "$bind" "$port" "$@" || FAIL=1
    stop
}

check 127.0.0.1 "localhost:P|200" "127.0.0.1:P|200" "[::1]:P|200" "localhost:9000|200" \
    "127.1:P|403" "0x7f000001:P|403" "2130706433:P|403" "127.0.0.1.:P|403" "127.0.0.2:P|403" "[::ffff:127.0.0.1]:P|403" \
    "[::ffff:7f00:1]:P|403" "evil.example:P|403" "localhost.evil.example:P|403"
check 127.0.0.2 "127.0.0.2:P|200" "127.0.0.2|200" "localhost:P|200" \
    "127.000.000.002:P|403" "127.2:P|403" "0x7f000002:P|403" "2130706434:P|403" "127.0.0.2.:P|403" "127.0.0.3:P|403" \
    "[::ffff:127.0.0.2]:P|403" "[::ffff:7f00:2]:P|403" "evil.example:P|403"
check ::ffff:127.0.0.1 "[::ffff:127.0.0.1]:P|200" "[::ffff:7f00:1]:P|200" "[::FFFF:7F00:1]:P|200" "localhost:9000|200" \
    "[::ffff:127.0.0.2]:P|403" "[::ffff:7f00:2]:P|403" "[0:0:0:0:0:ffff:7f00:1]:P|403" "[::ffff:127.1]:P|403" \
    "127.0.0.2:P|403" "127.1:P|403" "evil.example:P|403"
check ::1 "[::1]:P|200" "[::1]|200" \
    "[0:0:0:0:0:0:0:1]:P|403" "[::0001]:P|403" "[0::1]:P|403" "[::1%lo]:P|403" "::1:P|403" "evil.example:P|403"

if [ "$FAIL" = 0 ]; then echo "OK 綁定位址的兩種寫法放行，其他寫法與攻擊者的名稱都回 403"; else echo "FAIL"; fi
exit "$FAIL"
